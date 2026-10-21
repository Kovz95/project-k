// Metric picker rollout (docs/metric-picker-rollout-plan.md): browser suite.
// Boots a SCRATCH server on the synthetic FactSet dataset, seeds the synthetic
// fundamentals workbook (so parsed "AAA › …" groups exist), serves the editable
// client through vite.verify.config.mts and drives every converted picker
// site through the same generic checklist: family tabs + counts, Fundamentals
// / Market scoping, cross-family search with the empty hint, pick → trigger
// label, reopen shows the selection, Escape closes, scope persists app-wide.
// Never touches the repo's data/.
//
// usage: node verify-metric-pickers.mjs [--port=5396] [--vite=5212] [--keep] [--shots=DIR] [--only=<testId>]
//        node verify-metric-pickers.mjs --app=https://45.63.20.126 [--ticker-a=DLR --ticker-b=WY]
//   --app drives a RUNNING deployment instead (prod verify): no scratch
//   server, no seeding, and every non-GET /api request is aborted at the
//   network level so the run cannot write workspaces / prefs / page state.
//   The parsed-fundamental probe row is taken from that server's catalog.
//   Needs python3 (openpyxl, python-calamine), Chrome, and puppeteer-core in the
//   global npm prefix (same as verify-fundamentals-ui.mjs).
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { spawn, execFileSync } from "child_process";

const require = createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/");
const puppeteer = require("puppeteer-core");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")));
const args = process.argv.slice(2);
const arg = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || `--${k}=${d}`).slice(k.length + 3);
const PORT = parseInt(arg("port", "5396"), 10), VITE = parseInt(arg("vite", "5212"), 10);
const KEEP = args.includes("--keep");
const ONLY = arg("only", "");
const IDS = arg("ids", "").split(",").map((s) => s.trim()).filter(Boolean); // --ids=a,b,c subset
const SHOTS = path.resolve(arg("shots", path.join(os.tmpdir(), "reit-viz-metric-picker-shots")));
fs.mkdirSync(SHOTS, { recursive: true });
const EXT_APP = arg("app", "").replace(/\/$/, "");
const B = EXT_APP || `http://localhost:${PORT}`, APP = EXT_APP || `http://localhost:${VITE}`;
let TK_A = arg("ticker-a", EXT_APP ? "DLR" : "AAA"), TK_B = arg("ticker-b", EXT_APP ? "WY" : "BBB");
const isWin = process.platform === "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (EXT_APP) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

let pass = 0, fail = 0; const failures = [];
function check(name, ok, detail = "") {
  const d = detail === "" ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`;
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; failures.push(`${name}${d}`); console.log(`  FAIL ${name}${d}`); }
}

// ── scratch dataset (local mode only) ─────────────────────────────────────
const SCRATCH = path.join(os.tmpdir(), `reit-viz-mp-${Date.now()}`);
const DATA = path.join(SCRATCH, "data"), FIX = path.join(SCRATCH, "fixtures");
function link(name) {
  const target = path.join(REPO, name), at = path.join(SCRATCH, name);
  if (isWin) execFileSync("cmd", ["/c", "mklink", "/J", at, target], { stdio: "ignore" }); else fs.symlinkSync(target, at, "dir");
}
function unlink(name) {
  const at = path.join(SCRATCH, name);
  try { if (isWin) execFileSync("cmd", ["/c", "rmdir", at], { stdio: "ignore" }); else fs.unlinkSync(at); } catch { /* gone */ }
}
const WB_FS = path.join(FIX, "factset.xlsx"), WB_FUND = path.join(FIX, "fundamentals.xlsx");
if (!EXT_APP) {
  fs.mkdirSync(FIX, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
  link("node_modules"); link("scripts");
  const PYENV = { ...process.env, PYTHONIOENCODING: "utf-8" };
  const py = (s, ...a) => execFileSync("python3", [path.join(REPO, "scripts", "test-fixtures", s), ...a], { stdio: "inherit", env: PYENV });
  py("make-factset-workbook.py", WB_FS, "2023-01-02", "800");
  py("make-fundamentals-workbook.py", WB_FUND);
  execFileSync("python3", [path.join(REPO, "scripts", "parse-workbook.py"), WB_FS, DATA], { env: { ...PYENV, DATA_SOURCE: "factset" }, stdio: ["ignore", "ignore", "inherit"] });
  fs.writeFileSync(path.join(DATA, "baskets.json"), "[]");
}

// ── processes ─────────────────────────────────────────────────────────────
let log = ""; const procs = [];
function spawnLogged(cmd, cargs, opts) {
  const p = spawn(cmd, cargs, { shell: isWin, stdio: ["ignore", "pipe", "pipe"], ...opts });
  p.stdout.on("data", (d) => { log += d; }); p.stderr.on("data", (d) => { log += d; });
  procs.push(p); return p;
}
async function waitLog(re, ms, what) { const t0 = Date.now(); while (!re.test(log)) { if (Date.now() - t0 > ms) throw new Error(`${what} did not start:\n${log.slice(-1500)}`); await sleep(300); } }
async function startAll() {
  spawnLogged(isWin ? "npx.cmd" : "npx", ["tsx", "--tsconfig", path.join(REPO, "tsconfig.json"), path.join(REPO, "server", "index.ts")],
    { cwd: SCRATCH, env: { ...process.env, NODE_ENV: "development", SKIP_CLIENT: "1", PORT: String(PORT), DB_PATH: path.join(SCRATCH, "data.db") } });
  await waitLog(/serving on port/, 90_000, "server");
  spawnLogged(isWin ? "npx.cmd" : "npx", ["vite", "--config", "vite.verify.config.mts", "--port", String(VITE)], { cwd: REPO, env: { ...process.env, VERIFY_API: B } });
  await waitLog(/ready in/, 90_000, "vite");
}
function killAll() {
  for (const p of procs) { try { if (isWin) execFileSync("taskkill", ["/F", "/T", "/PID", String(p.pid)], { stdio: "ignore" }); else p.kill("SIGKILL"); } catch { /* gone */ } }
}
const getJ = async (p) => (await fetch(B + p)).json();

// ── browser ───────────────────────────────────────────────────────────────
let browser, page; const errs = [];
async function boot(hash = "#/", extraLs = {}) {
  if (page) await page.close().catch(() => {});
  page = await browser.newPage(); await page.setViewport({ width: 1500, height: 1000 });
  page.on("pageerror", (e) => errs.push("pageerror " + e.message));
  page.on("dialog", (d) => d.accept());
  if (EXT_APP) {
    // Read-only against a live deployment: abort every write to its API.
    await page.setRequestInterception(true);
    page.on("request", (r) => { if (r.method() !== "GET" && /\/api\//.test(r.url())) r.abort(); else r.continue(); });
  }
  await page.evaluateOnNewDocument((extra, ext) => {
    if (sessionStorage.getItem("__suite_seeded")) return;
    localStorage.clear(); if (!ext) localStorage.setItem("reit-viz:data-mode", "factset"); sessionStorage.setItem("__suite_seeded", "1");
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
  }, extraLs, !!EXT_APP);
  await page.goto(`${APP}/${hash}`, { waitUntil: "networkidle2", timeout: 120000 });
  await page.waitForSelector('[data-testid="data-mode-switch"]', { timeout: 60000 });
  await sleep(1200);
}
const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
const text = (sel) => page.$eval(sel, (e) => e.innerText.trim()).catch(() => null);
const exists = (sel) => page.$(sel).then((h) => !!h);
async function clickText(selector, needle) {
  const hs = await page.$$(selector);
  for (const h of hs) { const t = await h.evaluate((e) => e.innerText || ""); if (t.includes(needle)) { try { await h.click(); } catch { await h.evaluate((e) => e.click()); } return true; } }
  return false;
}
async function waitFor(sel, ms = 30000) { await page.waitForSelector(sel, { timeout: ms }); }
// Triggers inside scrolled sidebars / long toolbars: bring into view first.
async function clickSel(sel) {
  await page.$eval(sel, (e) => e.scrollIntoView({ block: "center", inline: "center" }));
  await sleep(150);
  // A trigger under another layer (restored prod layouts) still takes a DOM click.
  try { await page.click(sel); } catch { await page.$eval(sel, (e) => e.click()); }
}
async function waitGone(sel, ms = 10000) { await page.waitForSelector(sel, { hidden: true, timeout: ms }); }
const setInput = (sel, v) => page.$eval(sel, (e, v) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); }, v);
const q = (s) => `[data-testid="${s}"]`;
const esc = (s) => s.replace(/"/g, '\\"');

// ── the generic popover-picker checklist ──────────────────────────────────
// site: { id, route, testId, setup?(page), fundItem, marketPick, mode: "single"|"add"|"multi", after?(page, pick),
//         lite?: true   — category-subset pickers (valuation-only, estimates-only…) never show
//                         both families: open → search → pick → Escape only
//         optional?: true — skip (not fail) when the trigger is not on the page }
let FUND_ITEM = "AAA · Total revenue (Q)";
async function drivePicker(site) {
  // testId may be a prefix resolver: `{ prefix: "metric-swap-" }` picks the first
  // matching trigger on the page (ids that embed a pane / wall id).
  let T = site.testId;
  const needsResolve = typeof T === "object";
  const panelOf = (t) => q(`${t}-panel`);
  console.log(`▶ ${site.id} (${site.route} · ${needsResolve ? T.prefix + "*" : T})`);
  await boot(site.route);
  if (site.setup) await site.setup(page);
  if (needsResolve) {
    const found = await page.waitForSelector(`[data-testid^="${esc(T.prefix)}"]`, { timeout: 8000 }).catch(() => null);
    const id = found ? await found.evaluate((e) => e.getAttribute("data-testid")) : null;
    if (!id) { console.log(`  SKIP ${site.id}: no ${T.prefix}* trigger on this page`); return; }
    T = id;
  }
  const panel = panelOf(T);
  const tabCount = (k) => page.$eval(`${q(`${T}-family-${k}`)} span:last-child`, (e) => parseInt(e.textContent, 10)).catch(() => null);
  const activeTab = () => page.$eval(`${q(`${T}-family-tabs`)} [data-active="1"]`, (e) => e.getAttribute("data-testid")).catch(() => null);
  const catIds = () => page.$$eval(`${panel} [data-testid^="${esc(T)}-cat-"]`, (els, pre) => els.map((e) => e.getAttribute("data-testid").slice(pre.length)), `${T}-cat-`);
  const optExists = (m) => exists(`${panel} ${q(`${T}-opt-${m}`)}`);
  if (site.optional && !(await page.waitForSelector(q(T), { timeout: 8000 }).catch(() => null))) { console.log(`  SKIP ${site.id}: trigger not on this page`); return; }
  await waitFor(q(T));
  await clickSel(q(T));
  await waitFor(panel);
  await sleep(600);
  check(`${site.id}: panel opens with the search box focused`, await page.evaluate((sel) => document.activeElement === document.querySelector(sel), q(`${T}-search`)));
  if (site.lite) {
    // Rows other than the kept "Current" one (the synthetic dataset may back
    // none of a subset picker's metrics — then there is nothing to test here).
    const pickable = () => page.$$eval(`${panel} [cmdk-item][data-testid^="${esc(T)}-opt-"]:not([data-selected-metric])`, (els, pre) => els.map((e) => e.getAttribute("data-testid").slice(pre.length)).filter(Boolean), `${T}-opt-`);
    const rows = await pickable();
    await shot(`${site.id}-open`);
    if (rows.length === 0) { console.log(`  SKIP ${site.id}: no pickable rows on this dataset`); await page.keyboard.press("Escape"); await waitGone(panel).catch(() => {}); return; }
    const before = rows.length;
    await page.type(q(`${T}-search`), site.query ?? "zzzz-no-such-metric");
    await sleep(400);
    const after = (await pickable()).length;
    check(`${site.id}: search narrows the list`, after < before || (site.query && after > 0 && after <= before), { before, after });
    await setInput(q(`${T}-search`), "");
    await sleep(300);
    const first = (await pickable())[0] ?? null;
    if (first) {
      await clickSel(`${panel} ${q(`${T}-opt-${first}`)}`);
      await waitGone(panel);
      check(`${site.id}: pick closes and the trigger shows it`, (await page.$eval(q(T), (e) => e.getAttribute("data-value"))) === first, { first, label: await text(q(T)) });
    } else {
      check(`${site.id}: list has a pickable row`, false, "no unselected row");
    }
    return;
  }
  check(`${site.id}: family tabs All / Market / Fundamentals`, (await exists(q(`${T}-family-all`))) && (await exists(q(`${T}-family-market`))) && (await exists(q(`${T}-family-fundamental`))));
  const nAll = await tabCount("all"), nMkt = await tabCount("market"), nFund = await tabCount("fundamental"), nOther = (await tabCount("other")) ?? 0;
  check(`${site.id}: counts add up`, nAll > 0 && nMkt > 0 && nFund > 0 && nAll === nMkt + nFund + nOther, { nAll, nMkt, nFund, nOther });
  await shot(`${site.id}-open`);
  // Fundamentals scope
  await clickSel(q(`${T}-family-fundamental`));
  await sleep(400);
  const catsFund = await catIds();
  check(`${site.id}: Fundamentals scope shows parsed groups and no Price / Valuation`, catsFund.some((c) => c.includes(" › ")) && !catsFund.includes("Price") && !catsFund.includes("Valuation"), catsFund.slice(0, 8));
  check(`${site.id}: parsed fundamental row offered there`, await optExists(site.fundItem ?? FUND_ITEM));
  // Market scope
  await clickSel(q(`${T}-family-market`));
  await sleep(400);
  const catsMkt = await catIds();
  check(`${site.id}: Market scope has no parsed groups and offers ${site.marketPick}`, !catsMkt.some((c) => c.includes(" › ")) && (await optExists(site.marketPick)), catsMkt);
  // Cross-family search + empty hint — query = the probe row's own name
  // ("AAA · Total revenue (Q)" → "Total revenue"), which no market metric contains.
  const fundQuery = (site.fundItem ?? FUND_ITEM).replace(/^.*? · /, "").replace(/\s*\((Q|FY|A)\)\s*$/, "");
  await page.type(q(`${T}-search`), fundQuery);
  await sleep(500);
  check(`${site.id}: fundamentals-only query from Market → empty hint`, (await catIds()).length === 0 && (await exists(q(`${T}-family-empty`))));
  check(`${site.id}: …Fundamentals count still reports the matches`, (await tabCount("fundamental")) >= 1 && (await tabCount("market")) === 0, { f: await tabCount("fundamental"), m: await tabCount("market") });
  await clickText(`${q(`${T}-family-empty`)} button`, "show all");
  await sleep(500);
  check(`${site.id}: 'show all' → All with the match listed`, (await activeTab()) === `${T}-family-all` && (await optExists(site.fundItem ?? FUND_ITEM)), { active: await activeTab() });
  await setInput(q(`${T}-search`), "");
  await sleep(300);
  // Pick
  await clickSel(`${panel} ${q(`${T}-opt-${site.marketPick}`)}`);
  if (site.mode === "multi") {
    await sleep(300);
    check(`${site.id}: multi pick keeps the panel open and checks the row`, (await exists(panel)) && (await page.$eval(`${panel} ${q(`${T}-opt-${site.marketPick}`)}`, (e) => e.getAttribute("data-selected-metric"))) === "1");
    await page.keyboard.press("Escape");
    await waitGone(panel);
  } else {
    await waitGone(panel);
    check(`${site.id}: pick closes the panel`, !(await exists(panel)));
    if (site.mode !== "add") {
      // Icon-button triggers (Charts pane buttons) carry no label; the reopen
      // check below still proves the value took.
      if (!site.iconTrigger) check(`${site.id}: trigger shows the pick`, (await text(q(T)))?.includes(site.labelOf ? site.labelOf(site.marketPick) : site.marketPick) && (await page.$eval(q(T), (e) => e.getAttribute("data-value"))) === site.marketPick, { label: await text(q(T)) });
      await clickSel(q(T));
      await waitFor(panel);
      await sleep(300);
      check(`${site.id}: reopen marks the selected row`, (await page.$eval(`${panel} ${q(`${T}-opt-${site.marketPick}`)}`, (e) => e.getAttribute("data-selected-metric")).catch(() => null)) === "1");
      await page.keyboard.press("Escape");
      await waitGone(panel);
      check(`${site.id}: Escape closes`, !(await exists(panel)));
    }
  }
  if (site.after) await site.after(page, site.marketPick);
  // Scope persistence (app-wide key)
  await clickSel(q(T));
  await waitFor(panel);
  await clickSel(q(`${T}-family-fundamental`));
  await sleep(200);
  check(`${site.id}: scope persisted under the app-wide key`, (await page.evaluate(() => localStorage.getItem("reit-viz.metricFamily.v1"))) === "fundamental");
  await clickSel(q(`${T}-family-all`));
  await page.keyboard.press("Escape");
  await waitGone(panel).catch(() => {});
}

// ── sites converted so far (one row per rollout phase entry) ──────────────
const pickTicker = async (trigger, tk) => { await clickSel(q(trigger)); await waitFor("[cmdk-input]"); await page.type("[cmdk-input]", tk); await sleep(300); await clickText("[cmdk-item]", tk); await sleep(1500); };
const openSidebarSection = async (section, probe) => { if (!(await exists(q(probe)))) { await clickSel(q(`section-${section}`)); await waitFor(q(probe)); } };
const SITES = [
  // Phase 0 pilot
  { id: "valuation", route: "#/valuation", testId: "val-metric-select", mode: "single", marketPick: "close",
    after: async (p) => { await sleep(1500); check("valuation: table re-queried for the picked metric", /close/i.test(await p.$eval('[data-testid="valuation-page"]', (e) => e.innerText))); } },
  // Phase 1 — the pages the user named
  { id: "pairs-metric-a", route: "#/pairs", testId: "pairs-metric-a", mode: "single", marketPick: "low",
    setup: async () => { await pickTicker("pairs-ticker-a", TK_A); await pickTicker("pairs-ticker-b", TK_B); } },
  { id: "pair-ratios", route: "#/pair-ratios", testId: "ratio-metric", mode: "single", marketPick: "close", labelOf: (m) => (m === "close" ? "Stock Price" : m) },
  { id: "distributions", route: "#/distributions", testId: "dist-metric", mode: "single", marketPick: "close" },
  { id: "charts-compare", route: "#/", testId: "compare-metric", mode: "single", marketPick: "low",
    setup: async () => { await openSidebarSection("compare", "compare-metric"); } },
  { id: "charts-pairs-formula", route: "#/", testId: "pf-metric-a", mode: "single", marketPick: "low",
    setup: async () => { await openSidebarSection("pairs", "pf-metric-a"); } },
  { id: "corr-series-a", route: "#/correlation", testId: "corr-series-a-metric", mode: "single", marketPick: "low",
    // The default Series A name (SPG) is not in the synthetic universe, so
    // coverage would leave only the current metric: pick AAA first.
    setup: async () => { await clickSel(q("tab-pairwise")); await sleep(300); await clickSel(q("corr-series-a")); await waitFor(q("corr-series-a-ticker")); await pickTicker("corr-series-a-ticker", TK_A); await waitFor(q("corr-series-a-metric")); } },
  { id: "corr-universe", route: "#/correlation", testId: "uni-corr-metric", mode: "single", marketPick: "low",
    setup: async () => { await clickSel(q("tab-matrix")); await waitFor(q("uni-corr-metric")); } },
  // Phase 2 — screening / ranking / cross-section pages
  { id: "screener-cond", route: "#/screener", testId: "select-metric", mode: "single", marketPick: "close", optional: true },
  { id: "screener-rv-val", route: "#/screener", testId: "select-rv-val", mode: "single", lite: true, optional: true },
  { id: "ranking-add", route: "#/ranking", testId: "add-metric-select", mode: "add", marketPick: "close",
    after: async (p) => { await sleep(800); check("ranking: picked metric became a column chip", (await p.$$eval("span", (els) => els.map((e) => e.innerText.trim()))).includes("close")); } },
  { id: "ranking-rev", route: "#/ranking", testId: "rev-metric-select", mode: "single", lite: true, query: "EPS",
    setup: async () => { await clickSel(q("toggle-revisions")); await waitFor(q("rev-metric-select")); } },
  { id: "scatter-x", route: "#/scatter", testId: "scatter-x", mode: "single", marketPick: "close" },
  { id: "scatter-size", route: "#/scatter", testId: "scatter-z", mode: "single", marketPick: "close",
    after: async (p) => { await p.click(q("scatter-z")); await waitFor(q("scatter-z-panel")); await p.click(`${q("scatter-z-panel")} ${q("scatter-z-opt-")}`); await waitGone(q("scatter-z-panel")); check("scatter: Size back to None (uniform)", /None/.test((await text(q("scatter-z"))) ?? "")); } },
  { id: "heatmap-add", route: "#/heatmap", testId: "heatmap-add-col", mode: "add", marketPick: "close", optional: true },
  { id: "factor-backtest-y", route: "#/factor-backtest", testId: "fb-metric-y", mode: "single", marketPick: "close" },
  { id: "relative-strength-add", route: "#/relative-strength", testId: "rse-add-metric", mode: "add", marketPick: "close", optional: true },
  { id: "premium-discount-val", route: "#/premium-discount", testId: "select-val-metric", mode: "single", lite: true, optional: true },
  { id: "premium-discount-growth", route: "#/premium-discount", testId: "select-growth-metric", mode: "single", lite: true, optional: true },
  { id: "pd-screener-val", route: "#/pd-screener", testId: "pds-val-metric", mode: "single", lite: true, optional: true },
  // Inside a shadcn Dialog (popover z-order check)
  { id: "basket-inspector", route: "#/", testId: "basket-math-metric", mode: "single", marketPick: "close", optional: true,
    setup: async () => {
      if (!(await exists('[data-testid^="basket-inspect-"]'))) { await clickSel(q("section-baskets")).catch(() => {}); await page.waitForSelector('[data-testid^="basket-inspect-"]', { timeout: 8000 }).catch(() => null); }
      const b = await page.$('[data-testid^="basket-inspect-"]');
      if (b) { await b.evaluate((e) => { e.scrollIntoView({ block: "center" }); e.click(); }); await waitFor(q("basket-math-metric")).catch(() => {}); }
    } },
  // Phase 3 — Charts internals, optimizers, walls, data
  { id: "charts-metric-swap", route: "#/", testId: { prefix: "metric-swap-" }, mode: "single", marketPick: "low", iconTrigger: true },
  { id: "charts-color-by", route: "#/", testId: { prefix: "colorby-pane-" }, mode: "single", marketPick: "low", iconTrigger: true },
  { id: "universe-default-eps", route: "#/universe", testId: "default-eps-fallback", mode: "single", marketPick: "close", optional: true,
    setup: async () => { await page.waitForSelector(q("default-eps-toggle"), { timeout: 15000 }).catch(() => null); if (!(await exists(q("default-eps-fallback")))) await clickSel(q("default-eps-toggle")).catch(() => {}); } },
  { id: "zscore", route: "#/z-optimizer", testId: "optimizer-metric", mode: "single", marketPick: "close", optional: true },
  { id: "pair-optimizer", route: "#/pair-optimizer", testId: "pair-opt-metric", mode: "single", marketPick: "close", optional: true },
  { id: "pair-rank-basis", route: "#/pair-rank", testId: "prk-basis", mode: "single", lite: true, query: "P/", optional: true },
  { id: "momentum-rev", route: "#/momentum", testId: "mom-rev-metric", mode: "single", lite: true, query: "EPS", optional: true },
  { id: "rerate", route: "#/val-rerate", testId: "rerate-metric-picker", mode: "multi", marketPick: "close", optional: true },
  { id: "walls-tile-metric", route: "#/walls", testId: { prefix: "wall-metric-" }, mode: "single", marketPick: "low" },
  { id: "data-require-col", route: "#/data", testId: "dx-require-col", mode: "single", lite: true, query: "close", optional: true,
    setup: async () => { await pickDataTicker(); } },
];
// Data Explorer: choose the probe ticker and wait until its columns are in.
async function pickDataTicker() {
  await clickSel(q("data-ticker-picker")); await waitFor(q(`data-ticker-${TK_A}`)); await clickSel(q(`data-ticker-${TK_A}`));
  for (let i = 0; i < 60; i++) { const t = (await text(q("data-column-picker"))) ?? ""; if (/\(\d+\/[1-9]\d*\)/.test(t)) break; await sleep(500); }
  await sleep(500);
}

// The Data Explorer Columns picker keeps its own multi-select list and only
// gained the family tabs: a dedicated check.
async function driveDataColumns() {
  console.log(`▶ data-columns (#/data · data-column-picker)`);
  await boot("#/data");
  await pickDataTicker();
  await clickSel(q("data-column-picker"));
  await waitFor(q("data-column-family-tabs"));
  const count = (k) => page.$eval(`${q(`data-column-family-${k}`)} span:last-child`, (e) => parseInt(e.textContent, 10)).catch(() => null);
  const nAll = await count("all"), nMkt = await count("market"), nFund = await count("fundamental"), nOther = (await count("other")) ?? 0;
  check("data-columns: family tabs with counts that add up", nAll > 0 && nMkt > 0 && nFund > 0 && nAll === nMkt + nFund + nOther, { nAll, nMkt, nFund, nOther });
  await clickSel(q("data-column-family-fundamental"));
  await sleep(300);
  // Group headers are the bold uppercase dividers inside the list (the family
  // tabs use tracking-wide, the headers tracking-wider).
  const groupHeads = await page.$$eval("[data-radix-popper-content-wrapper] div.font-semibold.uppercase.tracking-wider", (els) => els.map((e) => e.textContent.trim()));
  check("data-columns: Fundamentals scope lists only parsed / fundamental groups", groupHeads.length > 0 && groupHeads.every((h) => h.includes("›") || /^(DEFAULT|GROWTH|ESTIMATES|GUIDANCE|REPORTED|REIT|RETURNS|BANKS|INSURANCE|DIVIDENDS)/i.test(h)), groupHeads.slice(0, 6));
  await clickSel(q("data-column-family-all"));
  await page.keyboard.press("Escape");
  await sleep(300);
}

let exitCode = 1;
try {
  console.log(`${EXT_APP ? `app: ${EXT_APP}` : `scratch: ${SCRATCH}`}  shots: ${SHOTS}`);
  if (!EXT_APP) {
    await startAll();
    check("server in factset mode", (await getJ("/api/data-mode")).active === "factset");
  } else {
    // Live deployment: find a parsed-fundamental series to probe with, and
    // the names that carry fundamentals (ticker-a/b default to DLR / WY).
    const cat = await getJ("/api/metric-catalog").catch(() => ({ metrics: {} }));
    const names = Object.keys(cat.metrics ?? {});
    const forA = names.find((n) => n.startsWith(`${TK_A} · `)) ?? names[0];
    if (forA) { FUND_ITEM = forA; if (!forA.startsWith(`${TK_A} · `)) TK_A = forA.split(" · ")[0]; }
    console.log(`  data-mode ${(await getJ("/api/data-mode").catch(() => ({}))).active ?? "?"} · catalog ${names.length} series · probe "${FUND_ITEM}" · tickers ${TK_A}/${TK_B}`);
    check("deployment has parsed fundamentals to probe with", !!forA, names.slice(0, 3));
  }
  browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--window-size=1500,1000", "--ignore-certificate-errors"] });

  if (!EXT_APP) {
    // ── Seed fundamentals through the Data Manager (direct upload) ───────
    console.log("seed fundamentals");
    await boot("#/");
    await clickSel(q("data-manager-btn"));
    await waitFor(q("fundamentals-panel"));
    const input = await page.$(q("fund-file-input"));
    await input.uploadFile(WB_FUND);
    let st = null;
    for (let i = 0; i < 240; i++) { st = await page.$eval(q("fund-upload-status"), (e) => e.getAttribute("data-status")).catch(() => null); if (st === "complete" || st === "error") break; await sleep(500); }
    check("fundamentals seeded (56 series in the catalog)", Object.keys((await getJ("/api/metric-catalog")).metrics).length === 56, { st });
  }

  // ── Charts sidebar still carries the tabs (now via the shared pieces) ──
  console.log("sidebar");
  await boot("#/");
  if (!(await exists(q("series-ticker-picker")))) await clickText("button", "Pick Series");
  await waitFor(q("series-ticker-picker"));
  if (!(await exists(q("metric-family-tabs"))) || !(await page.$eval(q("series-ticker-picker"), (e, t) => e.innerText.includes(t), TK_A).catch(() => false))) {
    await clickSel(q("series-ticker-picker")); await waitFor("[cmdk-input]"); await page.type("[cmdk-input]", TK_A); await sleep(300); await clickText("[cmdk-item]", TK_A); await sleep(2500);
  }
  await waitFor(q("metric-family-tabs"));
  check("sidebar: family tabs render", (await exists(q("metric-family-market"))) && (await exists(q("metric-family-fundamental"))));
  await clickSel(q("metric-family-fundamental"));
  await sleep(300);
  check("sidebar: Fundamentals scope lists the parsed row", await exists(`[data-testid="metric-${FUND_ITEM}"]`));
  check("sidebar: scope written to the app-wide key (legacy key gone)", (await page.evaluate(() => [localStorage.getItem("reit-viz.metricFamily.v1"), localStorage.getItem("reit-viz.sidebarMetricFamily.v1")])).join("|") === "fundamental|");
  await clickSel(q("metric-family-all"));

  for (const site of SITES) {
    if (ONLY && site.id !== ONLY && site.testId !== ONLY && site.testId?.prefix !== ONLY) continue;
    if (IDS.length && !IDS.includes(site.id)) continue;
    try { await drivePicker(site); } catch (e) { fail++; failures.push(`${site.id}: crashed — ${e?.message ?? e}`); console.log(`  CRASH ${site.id}: ${e?.message ?? e}`); await shot(`${site.id}-crash`); }
  }
  if ((!ONLY && !IDS.length) || IDS.includes("data-columns") || ONLY === "data-columns") {
    try { await driveDataColumns(); } catch (e) { fail++; failures.push(`data-columns: crashed — ${e?.message ?? e}`); console.log(`  CRASH data-columns: ${e?.message ?? e}`); await shot("data-columns-crash"); }
  }

  check("no page errors", errs.length === 0, errs.slice(0, 5));
  exitCode = fail ? 1 : 0;
} catch (e) {
  fail++; failures.push(`suite crashed: ${e?.stack ?? e}`);
  console.log(`  CRASH ${e?.message ?? e}`);
  if (page) await shot("crash");
  console.log(log.slice(-2500));
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  killAll();
  await sleep(800);
  if (!EXT_APP) {
    unlink("node_modules"); unlink("scripts");
    if (KEEP) console.log(`kept ${SCRATCH}`); else { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* locked */ } }
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) { console.log("failures:"); for (const f of failures) console.log(`  - ${f}`); }
process.exit(exitCode);
