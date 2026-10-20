// Data modes (docs/data-source-modes-plan.md, verify plan Phase B5/B6): browser
// suite. Boots a SCRATCH server with both modes populated from the synthetic
// fixtures, serves the editable client through vite.verify.config.mts, and
// drives headless Chrome through: the header/inline mode switches, per-mode
// browser storage, the stale-mirror reconcile reload, the empty-mode banner,
// the upload picker + reload-into-mode, and every tagged saved item (workspaces,
// baskets, Charts views, My Charts, page presets, optimizer presets), including
// the missing-metrics handling on views. Never touches the repo's data/.
//
// usage: node verify-data-modes-ui.mjs [--port=5391] [--vite=5210] [--keep] [--shots=DIR]
//   Needs python3 (openpyxl, python-calamine), Chrome, and puppeteer-core in the
//   global npm prefix (same as verify-full-crawl.mjs).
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
const PORT = parseInt(arg("port", "5391"), 10), VITE = parseInt(arg("vite", "5210"), 10);
const KEEP = args.includes("--keep");
const SHOTS = path.resolve(arg("shots", path.join(os.tmpdir(), "reit-viz-modes-ui-shots")));
fs.mkdirSync(SHOTS, { recursive: true });
const B = `http://localhost:${PORT}`, APP = `http://localhost:${VITE}`;
const J = { "Content-Type": "application/json" };
const isWin = process.platform === "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0; const failures = [];
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; failures.push(`${name}${detail ? ` — ${detail}` : ""}`); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}

// ── scratch server (same layout as verify-data-modes.mjs) ─────────────────
const SCRATCH = path.join(os.tmpdir(), `reit-viz-modes-ui-${Date.now()}`);
const DATA = path.join(SCRATCH, "data"), FIX = path.join(SCRATCH, "fixtures");
fs.mkdirSync(FIX, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
const link = (n) => { const t = path.join(REPO, n), a = path.join(SCRATCH, n); if (isWin) execFileSync("cmd", ["/c", "mklink", "/J", a, t], { stdio: "ignore" }); else fs.symlinkSync(t, a, "dir"); };
const unlink = (n) => { const a = path.join(SCRATCH, n); try { if (isWin) execFileSync("cmd", ["/c", "rmdir", a], { stdio: "ignore" }); else fs.unlinkSync(a); } catch { /* gone */ } };
link("node_modules"); link("scripts");
const py = (s, ...a) => execFileSync("python3", [path.join(REPO, "scripts", "test-fixtures", s), ...a], { stdio: "ignore" });
const WB_FS = path.join(FIX, "factset.xlsx"), WB_BBG = path.join(FIX, "bloomberg.xlsx");
py("make-factset-workbook.py", WB_FS); py("make-bloomberg-workbook.py", WB_BBG);
execFileSync("python3", [path.join(REPO, "scripts", "parse-workbook.py"), WB_FS, DATA], { env: { ...process.env, DATA_SOURCE: "factset" }, stdio: "ignore" });
fs.writeFileSync(path.join(DATA, "baskets.json"), "[]");

let server = null, vite = null, log = "";
const procs = [];
function spawnLogged(cmd, cargs, opts) {
  const p = spawn(cmd, cargs, { shell: isWin, stdio: ["ignore", "pipe", "pipe"], ...opts });
  p.stdout.on("data", (d) => { log += d; }); p.stderr.on("data", (d) => { log += d; });
  procs.push(p); return p;
}
async function waitLog(re, ms, what) { const t0 = Date.now(); while (!re.test(log)) { if (Date.now() - t0 > ms) throw new Error(`${what} did not start:\n${log.slice(-1500)}`); await sleep(300); } }
async function startAll() {
  server = spawnLogged(isWin ? "npx.cmd" : "npx", ["tsx", "--tsconfig", path.join(REPO, "tsconfig.json"), path.join(REPO, "server", "index.ts")],
    { cwd: SCRATCH, env: { ...process.env, NODE_ENV: "development", SKIP_CLIENT: "1", PORT: String(PORT), DB_PATH: path.join(SCRATCH, "data.db") } });
  await waitLog(/serving on port/, 90_000, "server");
  vite = spawnLogged(isWin ? "npx.cmd" : "npx", ["vite", "--config", "vite.verify.config.mts", "--port", String(VITE)],
    { cwd: REPO, env: { ...process.env, VERIFY_API: B } });
  await waitLog(/ready in/, 90_000, "vite");
}
function killAll() {
  for (const p of procs) { try { if (isWin) execFileSync("taskkill", ["/F", "/T", "/PID", String(p.pid)], { stdio: "ignore" }); else p.kill("SIGKILL"); } catch { /* gone */ } }
}

const getJ = async (p, base = B) => (await fetch(base + p)).json();
const post = async (p, body, base = B) => { const r = await fetch(base + p, { method: "POST", headers: J, body: JSON.stringify(body) }); return r.json().catch(() => null); };
const switchTo = (m) => post("/api/data-mode", { mode: m });
async function upload(file, mergeMode, dataMode) {
  const fd = new FormData(); fd.append("mergeMode", mergeMode); fd.append("dataMode", dataMode);
  fd.append("workbook", new Blob([fs.readFileSync(file)]), path.basename(file));
  const { jobId } = await (await fetch(`${B}/api/data/server-parse-async`, { method: "POST", body: fd })).json();
  for (let i = 0; i < 600; i++) { const j = await getJ(`/api/data/job/${jobId}`); if (j.status === "complete" || j.status === "error") return j; await sleep(500); }
  throw new Error("job timeout");
}

// ── browser helpers ───────────────────────────────────────────────────────
let browser, page, navs = 0; const errs = [];
async function newPage() {
  if (page) await page.close().catch(() => {});
  page = await browser.newPage(); await page.setViewport({ width: 1500, height: 1000 });
  page.on("pageerror", (e) => errs.push("pageerror " + e.message));
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) navs++; });
}
// Boot a fresh tab in `mode`: the server is put in that mode first (so no
// reconcile reload fires), and storage is seeded before the app's scripts run —
// once per tab (sessionStorage marker), so the seed survives in-tab reloads.
async function bootIn(mode, hash = "#/", extraLs = {}) {
  await switchTo(mode);
  await newPage();
  await page.evaluateOnNewDocument((m, extra) => {
    if (sessionStorage.getItem("__suite_seeded")) return;
    localStorage.clear(); localStorage.setItem("reit-viz:data-mode", m);
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
    sessionStorage.setItem("__suite_seeded", "1");
  }, mode, extraLs);
  await page.goto(`${APP}/${hash}`, { waitUntil: "networkidle2", timeout: 120000 });
  await page.waitForSelector('[data-testid="data-mode-switch"]', { timeout: 60000 });
  await sleep(1500);
}
const header = () => page.$eval('[data-testid="data-mode-switch"]', (e) => e.getAttribute("data-mode"));
const waitReload = async (n0, ms = 30000) => { const t = Date.now(); while (navs === n0 && Date.now() - t < ms) await sleep(200); await page.waitForSelector('[data-testid="data-mode-switch"]', { timeout: 60000 }); await sleep(1200); };
const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.innerText.trim().replace(/\n+/g, " | ")));

let exitCode = 1;
try {
  console.log(`scratch: ${SCRATCH}  shots: ${SHOTS}`);
  await startAll();
  // Populate bloomberg too, then seed tagged items in each mode.
  const up = await upload(WB_BBG, "replace", "bloomberg");
  if (up.status !== "complete") throw new Error(`seed upload failed: ${up.error}`);
  await post("/api/workspaces", { name: "W-bbg", state: { v: 1, tabs: {} } });
  await post("/api/chart-view-templates", { label: "V-bbg", metrics: ["close"] });
  await post("/api/chart-view-templates", { label: "V-mix", metrics: ["close", "px open", "EPS FY1"] }); // px open is Bloomberg-only
  await post("/api/chart-view-templates", { label: "V-none", metrics: ["px open", "px high"] });
  await post("/api/custom-charts", { name: "C-bbg", state: {} });
  await switchTo("factset");
  await post("/api/workspaces", { name: "W-fs", state: { v: 1, tabs: {} } });
  await post("/api/chart-view-templates", { label: "V-fs", metrics: ["close"] });
  await post("/api/custom-charts", { name: "C-fs", state: {} });
  await post("/api/baskets", { id: "tb1", name: "TB-fs", tickers: ["AAA"], createdAt: 1, updatedAt: 1, weighting: "equal", rebalance: "none", customWeights: {}, volLookback: 60 });
  // prefs are answered in memory by the verify vite — seed through it
  await post("/api/prefs/reit-viz%3Aauto-trendline%3Apresets", { value: [{ id: "a", name: "P-bbg", config: {}, dataMode: "bloomberg" }, { id: "b", name: "P-fs", config: {}, dataMode: "factset" }, { id: "c", name: "P-old", config: {} }] }, APP);
  await post("/api/prefs/walls%3Av1", { value: { walls: [{ id: "w-bbg", name: "Wall-bbg", source: { kind: "list", tickers: ["ZZA"] }, layout: "2x1", template: { metrics: ["close"], sync: true }, createdAt: 1, updatedAt: 1, dataMode: "bloomberg" }, { id: "w-fs", name: "Wall-fs", source: { kind: "list", tickers: ["AAA"] }, layout: "2x1", template: { metrics: ["close"], sync: true }, createdAt: 1, updatedAt: 1, dataMode: "factset" }] } }, APP);
  await post("/api/prefs/reit-viz%3Aoptimizer-presets", { value: { dualma: [{ id: "o1", optimizer: "dualma", name: "O-bbg", inputs: {}, createdAt: 1, updatedAt: 1, dataMode: "bloomberg" }, { id: "o2", optimizer: "dualma", name: "O-fs", inputs: {}, createdAt: 1, updatedAt: 1, dataMode: "factset" }] } }, APP);

  browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--window-size=1500,1000"] });

  console.log("B5 switches + storage");
  await bootIn("factset");
  check("header shows factset", (await header()) === "factset");
  await page.evaluate(() => localStorage.setItem("dualma:results", "FS"));
  await page.click('[data-testid="data-mode-switch"]'); await page.waitForSelector('[data-testid="data-mode-option-bloomberg"]');
  check("menu lists both modes with counts", /2 names/.test(await page.$eval('[data-testid="data-mode-option-bloomberg"]', (e) => e.innerText)));
  let n0 = navs; await page.click('[data-testid="data-mode-option-bloomberg"]'); await waitReload(n0);
  check("header switch reloads into bloomberg", (await header()) === "bloomberg");
  check("scoped key not visible across modes", (await page.evaluate(() => localStorage.getItem("dualma:results"))) === null);
  await page.evaluate(() => localStorage.setItem("dualma:results", "BBG"));
  check("both copies exist in storage", (await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("dualma:results")).sort().join(","))) === "dualma:results,dualma:results@factset");
  check("IDB price cache per mode", (await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort().join(","))).includes("reit-viz-price-cache@factset"));
  await page.click('[data-testid="workspace-btn-nav"]'); await page.waitForSelector('[data-testid="data-mode-inline-factset"]');
  n0 = navs; await page.click('[data-testid="data-mode-inline-factset"]'); await waitReload(n0);
  check("inline switch (Workspaces) back to factset", (await header()) === "factset" && (await page.evaluate(() => localStorage.getItem("dualma:results"))) === "FS");
  await page.evaluate(() => localStorage.setItem("reit-viz:data-mode", "bloomberg")); // stale mirror
  n0 = navs; await page.reload(); await page.waitForSelector('[data-testid="data-mode-switch"]'); await sleep(4000);
  check("stale mirror reconciles with exactly one extra reload", navs - n0 === 2 && (await header()) === "factset", `navs=${navs - n0}`);

  console.log("B5 empty-mode banner");
  const hide = path.join(DATA, "modes", "factset", "tickers.json"), hidden = hide + ".hide";
  fs.renameSync(hide, hidden);
  await bootIn("factset", "#/universe");
  await page.waitForSelector('[data-testid="empty-data-mode-banner"]', { timeout: 30000 });
  check("empty banner names the mode and offers switch-back", /No FactSet data yet/.test(await page.$eval('[data-testid="empty-data-mode-banner"]', (e) => e.innerText)) && !!(await page.$('[data-testid="empty-mode-switch-back"]')));
  // the three levels Bloomberg hides (BICS has four): their filter chips read "Economy: All" etc.
  const fsFilters = () => page.evaluate(() => (document.body.innerText.match(/\b(Economy|Subsector|Subindustry):\s/g) || []).length);
  for (let i = 0; i < 30 && (await fsFilters()) < 3; i++) await sleep(500);
  check("empty FactSet mode shows six FactSet filters", (await fsFilters()) >= 3, `matched ${await fsFilters()}`);
  await shot("empty-banner");
  n0 = navs; await page.click('[data-testid="empty-mode-switch-back"]'); await waitReload(n0);
  check("banner switch-back works", (await header()) === "bloomberg" && !(await page.$('[data-testid="empty-data-mode-banner"]')));
  fs.renameSync(hidden, hide);
  await switchTo("factset");

  console.log("B5 upload picker");
  await bootIn("factset");
  await page.click('[data-testid="data-manager-btn"]'); await page.waitForSelector('[data-testid="data-mode-upload-picker"]');
  const pick = () => page.$eval('[data-testid="data-mode-upload-picker"]', (e) => e.innerText.replace(/\n+/g, " | "));
  check("picker defaults to the active mode", /App is showing FactSet/.test(await pick()));
  await page.click('[data-testid="upload-data-mode-bloomberg"]'); await sleep(300);
  check("picking the other mode shows the switch note + ratio panel", /switches to Bloomberg mode/.test(await pick()) && /Valuation ratios/.test(await page.evaluate(() => document.body.innerText)));
  await shot("upload-picker");
  await page.click('[data-testid="upload-mode-update"]');
  const input = await page.waitForSelector('[data-testid="update-file-input"]');
  n0 = navs; await input.uploadFile(WB_BBG);
  await waitReload(n0, 120000);
  check("Update Dates upload into the other mode reloads into it", (await header()) === "bloomberg");

  console.log("B6 workspaces");
  await bootIn("factset");
  await page.click('[data-testid="workspace-btn-nav"]'); await page.waitForSelector('[data-testid^="workspace-item-"]');
  const rows = await page.$$eval('[data-testid^="workspace-item-"]', (els) => els.map((e) => e.innerText.split("\n")[0] + (e.querySelector('[data-testid^="workspace-mode-chip-"]') ? "[chip]" : "")));
  check("other-mode workspace carries a chip", rows.includes("W-bbg[chip]") && rows.includes("W-fs"), rows.join(","));
  const wsId = (await getJ("/api/workspaces")).find((w) => w.name === "W-bbg").id;
  await page.click(`[data-testid="workspace-load-${wsId}"]`); await page.waitForSelector('[data-testid="workspace-cross-mode"]');
  check("cross-mode load prompts", /saved in Bloomberg mode/.test(await page.$eval('[data-testid="workspace-cross-mode"]', (e) => e.innerText)));
  await shot("workspace-cross-mode");
  n0 = navs; await page.click('[data-testid="workspace-cross-switch"]'); await waitReload(n0); await sleep(1500);
  check("switch-and-open lands in bloomberg with that workspace active", (await header()) === "bloomberg" && (await page.evaluate(() => localStorage.getItem("reit-viz:active-workspace-id"))) === String(wsId));

  console.log("B6 baskets");
  await bootIn("bloomberg", "#/baskets"); await sleep(1000);
  check("FactSet basket marked in Bloomberg mode", !!(await page.$('[data-testid="basket-mode-chip-tb1"]')));
  await bootIn("factset", "#/baskets"); await sleep(1000);
  check("…and not marked in its own mode", !(await page.$('[data-testid="basket-mode-chip-tb1"]')));

  console.log("B6 Charts views + My Charts");
  await bootIn("factset", "#/", { "reit-viz:saved-items-show-other-mode": "1" });
  await page.waitForSelector('[data-testid="view-selector"]'); await page.click('[data-testid="view-selector"]'); await page.waitForSelector('[data-testid^="custom-view-"]'); await sleep(300);
  const sel = '[data-testid^="custom-view-"]:not([data-testid^="custom-view-mode"]):not([data-testid^="custom-view-missing"])';
  let views = await texts(sel);
  check("views: other-mode chip + missing-metric labels", views.some((v) => /V-bbg \| Bloomberg$/.test(v)) && views.some((v) => /V-mix \| Bloomberg \| 1 of 3 not in FactSet/.test(v)) && views.some((v) => /V-none \| Bloomberg \| nothing in FactSet/.test(v)), views.join(" ; "));
  await shot("views-menu");
  await page.click('[data-testid="other-mode-toggle"] input'); await sleep(300);
  views = await texts(sel);
  check("views: toggle hides other-mode items", views.length === 1 && views[0] === "V-fs", views.join(","));
  await page.click('[data-testid="other-mode-toggle"] input'); await sleep(300);
  const vMix = (await getJ("/api/chart-view-templates")).find((v) => v.label === "V-mix").id;
  await page.click(`[data-testid="custom-view-${vMix}"]`); await sleep(3500);
  const heads = await page.evaluate(() => [...new Set([...document.querySelectorAll("div,span")].filter((e) => e.children.length === 0 && /^[A-Z]+ — /.test(e.textContent || "")).map((e) => e.textContent.trim().replace(/^[A-Z]+ — /, "")))]);
  const toast = await page.evaluate(() => [...document.querySelectorAll("li")].map((e) => e.innerText.replace(/\n/g, " ")).filter((t) => /Opened|nothing to show/.test(t)).join(" || "));
  check("opening a view skips the missing pane with a toast", heads.includes("Price") && heads.includes("EPS FY1") && !heads.includes("px open") && /without 1 of 3 panes/.test(toast), `${heads.join(",")} / ${toast}`);
  const vNone = (await getJ("/api/chart-view-templates")).find((v) => v.label === "V-none").id;
  await page.click('[data-testid="view-selector"]'); await page.waitForSelector(`[data-testid="custom-view-${vNone}"]`); await page.click(`[data-testid="custom-view-${vNone}"]`); await sleep(2000);
  check("a view with nothing available keeps the layout", /V-mix/.test(await page.$eval('[data-testid="view-selector"]', (e) => e.innerText)) && /nothing to show/.test(await page.evaluate(() => document.body.innerText)));
  await page.keyboard.press("Escape"); await sleep(300);
  await page.click('[data-testid="saved-charts-btn"]'); await sleep(600);
  const charts = await texts('[data-testid^="saved-chart-"]:not([data-testid^="saved-chart-mode"]):not([data-testid^="saved-charts"])');
  check("My Charts: other-mode chip", charts.some((c) => /C-bbg \| Bloomberg/.test(c)) && charts.includes("C-fs"), charts.join(","));
  await page.keyboard.press("Escape");

  console.log("B6 page presets + optimizer presets");
  await bootIn("factset", "#/auto-trendline-backtest", { "reit-viz:saved-items-show-other-mode": "1" });
  await page.waitForSelector('[data-testid="atl-presets"]'); await sleep(1500); await page.click('[data-testid="atl-presets"]'); await sleep(600);
  const presets = await page.$$eval('[data-testid^="atl-presets-apply-"]', (els) => els.map((e) => e.innerText + (e.parentElement.querySelector('[data-testid^="atl-presets-mode-"]') ? "[chip]" : "")));
  check("page presets: chips on other-mode and untagged items", presets.includes("P-bbg[chip]") && presets.includes("P-old[chip]") && presets.includes("P-fs"), presets.join(","));
  await page.click('[data-testid="other-mode-toggle"] input'); await sleep(300);
  check("page presets: toggle hides them", (await page.$$eval('[data-testid^="atl-presets-apply-"]', (els) => els.map((e) => e.innerText))).join(",") === "P-fs");
  await page.type('[data-testid="atl-presets-name"]', "P-new"); await page.click('[data-testid="atl-presets-save"]'); await sleep(800);
  check("saving a preset tags the current mode", (await page.evaluate(() => (JSON.parse(localStorage.getItem("reit-viz:auto-trendline:presets") || "[]").find((p) => p.name === "P-new") || {}).dataMode)) === "factset");
  await bootIn("factset", "#/dual-ma-optimizer", { "reit-viz:saved-items-show-other-mode": "1" }); await sleep(2500);
  const opts = () => page.evaluate(() => [...document.querySelectorAll("select option")].map((o) => o.textContent).filter((t) => /^O-/.test(t)));
  check("optimizer presets: other-mode suffix", (await opts()).join(",") === "O-bbg · Bloomberg,O-fs", (await opts()).join(","));
  await page.click('[data-testid="other-mode-toggle"] input'); await sleep(300);
  check("optimizer presets: toggle hides", (await opts()).join(",") === "O-fs");

  console.log("B6 walls");
  await bootIn("factset", "#/walls", { "reit-viz:saved-items-show-other-mode": "1" }); await page.waitForSelector('[data-testid^="wall-card-"]', { timeout: 60000 }); await sleep(1000);
  check("walls: other-mode chip", !!(await page.$('[data-testid="wall-mode-chip-w-bbg"]')) && !(await page.$('[data-testid="wall-mode-chip-w-fs"]')));
  await page.click('[data-testid="other-mode-toggle"] input'); await sleep(300);
  check("walls: toggle hides other-mode walls", (await page.$$('[data-testid^="wall-card-"]')).length === 1 && !!(await page.$('[data-testid="wall-card-w-fs"]')));

  check("no page errors across the run", errs.length === 0, errs.slice(0, 3).join(" | "));
  exitCode = fail ? 1 : 0;
} catch (e) {
  console.error("SUITE ERROR:", e?.stack || e);
  console.error(log.slice(-2500));
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  killAll();
  await sleep(800);
  unlink("node_modules"); unlink("scripts");
  if (!KEEP) { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* locked */ } } else console.log(`kept: ${SCRATCH}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
for (const f of failures) console.log(`  - ${f}`);
process.exit(exitCode);
