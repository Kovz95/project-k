// Fundamentals (docs/fundamentals-parser-plan.md, Phase 3 acceptance): browser
// suite. Boots a SCRATCH server on the synthetic FactSet dataset (2023–2025
// axis), serves the editable client through vite.verify.config.mts, and drives
// headless Chrome through: the Data Manager fundamentals card (preview tree,
// FYE per ticker, apply, status), the Charts Pick Series picker (catalog
// categories in workbook order, step rendering), the Data Explorer period
// table (catalog units), and the remove flow. Never touches the repo's data/.
//
// usage: node verify-fundamentals-ui.mjs [--port=5395] [--vite=5211] [--keep] [--shots=DIR]
//   Needs python3 (openpyxl, python-calamine), Chrome, and puppeteer-core in the
//   global npm prefix (same as verify-data-modes-ui.mjs).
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
const PORT = parseInt(arg("port", "5395"), 10), VITE = parseInt(arg("vite", "5211"), 10);
const KEEP = args.includes("--keep");
const SHOTS = path.resolve(arg("shots", path.join(os.tmpdir(), "reit-viz-fund-ui-shots")));
fs.mkdirSync(SHOTS, { recursive: true });
const B = `http://localhost:${PORT}`, APP = `http://localhost:${VITE}`;
const isWin = process.platform === "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0; const failures = [];
function check(name, ok, detail = "") {
  const d = detail === "" ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`;
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; failures.push(`${name}${d}`); console.log(`  FAIL ${name}${d}`); }
}

// ── scratch dataset ───────────────────────────────────────────────────────
const SCRATCH = path.join(os.tmpdir(), `reit-viz-fund-ui-${Date.now()}`);
const DATA = path.join(SCRATCH, "data"), FIX = path.join(SCRATCH, "fixtures");
fs.mkdirSync(FIX, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
function link(name) {
  const target = path.join(REPO, name), at = path.join(SCRATCH, name);
  if (isWin) execFileSync("cmd", ["/c", "mklink", "/J", at, target], { stdio: "ignore" }); else fs.symlinkSync(target, at, "dir");
}
function unlink(name) {
  const at = path.join(SCRATCH, name);
  try { if (isWin) execFileSync("cmd", ["/c", "rmdir", at], { stdio: "ignore" }); else fs.unlinkSync(at); } catch { /* gone */ }
}
link("node_modules"); link("scripts");
const PYENV = { ...process.env, PYTHONIOENCODING: "utf-8" };
const py = (s, ...a) => execFileSync("python3", [path.join(REPO, "scripts", "test-fixtures", s), ...a], { stdio: "inherit", env: PYENV });
const WB_FS = path.join(FIX, "factset.xlsx"), WB_FUND = path.join(FIX, "fundamentals.xlsx"), WB_FUND2 = path.join(FIX, "fundamentals-v2.xlsx");
py("make-factset-workbook.py", WB_FS, "2023-01-02", "800");
py("make-fundamentals-workbook.py", WB_FUND);
// v2: AAA Total revenue 1Q24 → 999 (a second workbook for the multi-file upload)
execFileSync("python3", ["-c", `
import openpyxl, sys
wb = openpyxl.load_workbook(sys.argv[1]); ws = wb["AAA-US"]
hdr = {ws.cell(1, c).value: c for c in range(4, ws.max_column + 1)}
for r in range(5, ws.max_row + 1):
    if ws.cell(r, 1).value == "Total revenue": ws.cell(r, hdr["1Q24"], 999.0)
wb.save(sys.argv[2])`, WB_FUND, WB_FUND2], { stdio: "inherit", env: PYENV });
execFileSync("python3", [path.join(REPO, "scripts", "parse-workbook.py"), WB_FS, DATA], { env: { ...PYENV, DATA_SOURCE: "factset" }, stdio: ["ignore", "ignore", "inherit"] });
fs.writeFileSync(path.join(DATA, "baskets.json"), "[]");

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
  await page.evaluateOnNewDocument((extra) => {
    if (sessionStorage.getItem("__suite_seeded")) return;
    localStorage.clear(); localStorage.setItem("reit-viz:data-mode", "factset"); sessionStorage.setItem("__suite_seeded", "1");
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
  }, extraLs);
  await page.goto(`${APP}/${hash}`, { waitUntil: "networkidle2", timeout: 120000 });
  await page.waitForSelector('[data-testid="data-mode-switch"]', { timeout: 60000 });
  await sleep(1200);
}
const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
const text = (sel) => page.$eval(sel, (e) => e.innerText.trim()).catch(() => null);
const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.innerText.trim())).catch(() => []);
const exists = (sel) => page.$(sel).then((h) => !!h);
async function clickText(selector, needle) {
  const hs = await page.$$(selector);
  for (const h of hs) { const t = await h.evaluate((e) => e.innerText || ""); if (t.includes(needle)) { await h.click(); return true; } }
  return false;
}
async function waitFor(sel, ms = 30000) { await page.waitForSelector(sel, { timeout: ms }); }

let exitCode = 1;
try {
  console.log(`scratch: ${SCRATCH}  shots: ${SHOTS}`);
  await startAll();
  check("server in factset mode", (await getJ("/api/data-mode")).active === "factset");
  browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args: ["--window-size=1500,1000"] });

  // ── A. Data Manager: preview → apply ──────────────────────────────────
  console.log("A Data Manager");
  await boot("#/");
  await page.click('[data-testid="data-manager-btn"]');
  await waitFor('[data-testid="fundamentals-panel"]');
  let statusLine0 = null;
  for (let i = 0; i < 20 && !/no fundamentals yet/.test(statusLine0 ?? ""); i++) { statusLine0 = await text('[data-testid="fund-status-line"]'); if (!/no fundamentals yet/.test(statusLine0 ?? "")) await sleep(300); }
  check("fundamentals card shows 'no fundamentals yet'", /no fundamentals yet/.test(statusLine0 ?? ""), statusLine0);
  check("Data Management order: market section, its upload controls, then the uploaded-workbooks audit, then fundamentals at the bottom", await page.evaluate(() => {
    const y = (sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? -1;
    return y('[data-testid="dm-section-market"]') < y('[data-testid="upload-mode-update"]') && y('[data-testid="upload-mode-update"]') < y('[data-testid="sources-toggle"]')
      && y('[data-testid="sources-toggle"]') < y('[data-testid="fundamentals-panel"]') && y('[data-testid="fundamentals-panel"]') < y('[data-testid="fund-workbooks"]');
  }));
  check("uploaded-fundamentals box says nothing uploaded yet", await exists('[data-testid="fund-workbooks-empty"]'));
  // Review-first keeps the preview → apply path for one workbook.
  await page.click('[data-testid="fund-review-first"]');
  check("upload button reads 'Preview workbook' in review mode", /Preview workbook/.test((await text('[data-testid="fund-upload-btn"]')) ?? ""));
  const input = await page.$('[data-testid="fund-file-input"]');
  await input.uploadFile(WB_FUND);
  await waitFor('[data-testid="fund-preview"]');
  await shot("a1-preview");
  check("preview lists AAA and BBB", (await exists('[data-testid="fund-preview-row-AAA"]')) && (await exists('[data-testid="fund-preview-row-BBB"]')));
  check("BBB FYE pre-selected as Jun (6)", (await page.$eval('[data-testid="fund-fye-BBB"]', (e) => e.value)) === "6", await page.$eval('[data-testid="fund-fye-BBB"]', (e) => e.value));
  check("AAA FYE from the cell", (await text('[data-testid="fund-preview-row-AAA"]'))?.includes("cell"));
  const tree = await text('[data-testid="fund-preview-tree"]');
  check("tree shows AAA › Income Statement › Revenue › Total revenue with units", /^AAA$/m.test(tree) && /Income Statement/.test(tree) && /Revenue/.test(tree) && /Total revenue\s+\$m/.test(tree), tree?.slice(0, 200));
  check("tree shows Balance Sheet", /Balance Sheet/.test(tree));
  check("tree metric order follows the sheet", tree.indexOf("Total revenue") < tree.indexOf("Rental revenue") && tree.indexOf("Rental revenue") < tree.indexOf("NOI margin"));
  const warn = await text('[data-testid="fund-preview-warnings"]');
  check("preview warns about FY25E", /FY25E/.test(warn ?? ""), warn);
  await page.click('[data-testid="fund-apply-btn"]');
  await waitFor('[data-testid="fund-result"]', 60000);
  await sleep(1500);
  const res = await text('[data-testid="fund-result"]');
  check("apply result: 2 names, 34 series, projected into FactSet, Bloomberg waiting", /Applied 2 names/.test(res) && /72 series/.test(res) && /FactSet: \d+ series \/ \d+ points onto 2 names/.test(res) && /Bloomberg: .*2 waiting/.test(res), res);
  check("status line updates", /2 names · 72 series/.test((await text('[data-testid="fund-status-line"]')) ?? ""), await text('[data-testid="fund-status-line"]'));
  check("still in factset (no reload needed)", (await getJ("/api/data-mode")).active === "factset");
  check("server catalog has 72 series", Object.keys((await getJ("/api/metric-catalog")).metrics).length === 72);
  check("show-transforms setting checkbox present and off", (await page.$eval('[data-testid="fund-show-transforms"]', (e) => e.checked)) === false);
  const wbText = await text('[data-testid="fund-workbooks"]');
  check("uploaded-workbooks box: both companies from fundamentals.xlsx with periods and FYE", /AAA/.test(wbText) && /BBB/.test(wbText) && (wbText.match(/fundamentals\.xlsx/g) || []).length >= 2 && /1Q23 → FY24/.test(wbText) && /Jun \(report dates\)/.test(wbText), wbText?.slice(0, 300));
  check("dropdown lists the workbook with its company count", (await page.$$eval('[data-testid="fund-workbook-select"] option', (els) => els.map((e) => e.textContent))).some((t) => /fundamentals\.xlsx — 2 companies/.test(t)), await page.$$eval('[data-testid="fund-workbook-select"] option', (els) => els.map((e) => e.textContent)));
  await shot("a2-applied");

  // ── A1b. Cross-company concept editor (docs/fundamentals-integration-plan.md, Phase A) ──
  console.log("A1b Concept editor");
  await waitFor('[data-testid="fund-concepts"]');
  let summary = null;
  for (let i = 0; i < 20 && !/of \d+ concepts mapped/.test(summary ?? ""); i++) { summary = await text('[data-testid="fund-concepts-summary"]'); if (!/mapped/.test(summary ?? "")) await sleep(300); }
  check("concept box summarises the first company's mappings", /AAA: \d+ of \d+ concepts mapped/.test(summary ?? ""), summary);
  await page.click('[data-testid="fund-concepts-toggle"]');
  await waitFor('[data-testid="fund-concept-select-revenue"]');
  check("AAA revenue is mapped from the sheet column", (await page.$eval('[data-testid="fund-concept-select-revenue"]', (e) => e.value)) === "Total revenue" && (await text('[data-testid="fund-concept-source-revenue"]')) === "sheet");
  await page.select('[data-testid="fund-concept-company"]', "BBB");
  await sleep(400);
  check("BBB revenue mapped by heuristics", (await page.$eval('[data-testid="fund-concept-select-revenue"]', (e) => e.value)) === "Total revenue" && (await text('[data-testid="fund-concept-source-revenue"]')) === "auto", await text('[data-testid="fund-concept-source-revenue"]'));
  check("BBB occupancy mapped by heuristics", (await page.$eval('[data-testid="fund-concept-select-occupancy"]', (e) => e.value)) === "Occupancy");
  await page.select('[data-testid="fund-concept-select-revenue"]', "Rental revenue");
  let src = null;
  const consoleLog = [];
  const onConsole = (m) => consoleLog.push(`${m.type()}: ${m.text().slice(0, 200)}`);
  page.on("console", onConsole);
  for (let i = 0; i < 60 && src !== "manual"; i++) { await sleep(300); src = await text('[data-testid="fund-concept-source-revenue"]'); }
  page.off("console", onConsole);
  if (src !== "manual") {
    const dbg = await page.evaluate(() => ({
      dialogs: document.querySelectorAll("[role=dialog]").length,
      box: document.querySelector('[data-testid="fund-concepts"]')?.innerText.slice(0, 500) ?? null,
      select: document.querySelector('[data-testid="fund-concept-select-revenue"]')?.value ?? null,
      row: document.querySelector('[data-testid="fund-concept-revenue"]')?.innerText ?? null,
      url: location.href,
    })).catch((e) => ({ evalError: String(e) }));
    console.log("  DEBUG A1b", JSON.stringify(dbg), JSON.stringify(consoleLog.slice(-8)));
  }
  check("picking a row saves a manual override", src === "manual" && (await page.$eval('[data-testid="fund-concept-select-revenue"]', (e) => e.value)) === "Rental revenue", src);
  const ccServer = await getJ("/api/fundamentals/concepts");
  check("server map follows", ccServer.byTicker?.BBB?.revenue?.row === "Rental revenue" && ccServer.byTicker.BBB.revenue.source === "override", ccServer.byTicker?.BBB?.revenue);
  await page.select('[data-testid="fund-concept-select-revenue"]', "");
  src = null;
  for (let i = 0; i < 60 && src !== "auto"; i++) { await sleep(300); src = await text('[data-testid="fund-concept-source-revenue"]'); }
  check("clearing the pick goes back to automatic", src === "auto" && (await page.$eval('[data-testid="fund-concept-select-revenue"]', (e) => e.value)) === "Total revenue", src);
  await shot("a2b-concepts");

  // ── A2. Background multi-workbook upload keeps running with the dialog closed ──
  console.log("A2 background upload");
  await page.click('[data-testid="fund-review-first"]'); // back to direct upload
  check("upload button reads 'Upload workbook(s)'", /Upload workbook\(s\)/.test((await text('[data-testid="fund-upload-btn"]')) ?? ""));
  await page.click('[data-testid="fund-merge-replace"]');
  const input2 = await page.$('[data-testid="fund-file-input"]');
  await input2.uploadFile(WB_FUND, WB_FUND2, WB_FS);
  await sleep(400);
  await waitFor('[data-testid="fund-upload-status"]');
  // close Data Management while it runs (the dialog's own × button)
  await page.$eval('[role="dialog"] button span.sr-only', (s) => s.parentElement.click());
  for (let i = 0; i < 20 && (await exists('[data-testid="fundamentals-panel"]')); i++) await sleep(250);
  check("dialog closed while the upload runs", !(await exists('[data-testid="fundamentals-panel"]')));
  let chipStatus = null;
  for (let i = 0; i < 240; i++) { chipStatus = await page.$eval('[data-testid="fund-upload-status"]', (e) => e.getAttribute("data-status")).catch(() => null); if (chipStatus === "complete" || chipStatus === "error") break; await sleep(500); }
  check("nav chip: fundamentals job completed with the dialog closed", chipStatus === "complete", chipStatus);
  const chipText = await text('[data-testid="fund-upload-status"]');
  check("chip reads '2 names from 2/3 workbooks' (the market workbook skipped)", /2 names from 2\/3 workbooks/.test(chipText ?? ""), chipText);
  await page.click('[data-testid="data-manager-btn"]');
  await waitFor('[data-testid="fundamentals-panel"]');
  await sleep(1000);
  check("status line: 2 names · 72 series", /2 names · 72 series/.test((await text('[data-testid="fund-status-line"]')) ?? ""), await text('[data-testid="fund-status-line"]'));
  check("job box lists each workbook's outcome, the market file as skipped", (await page.$$('[data-testid^="fund-job-file-"]')).length === 3 && (await page.$eval('[data-testid="fund-job-file-2"]', (e) => e.getAttribute("data-file-status"))) === "empty" && /FYE AAA Dec, BBB Jun/.test((await text('[data-testid="fund-job-file-0"]')) ?? ""), await text('[data-testid="fund-job-files"]'));
  const opts = await page.$$eval('[data-testid="fund-workbook-select"] option', (els) => els.map((e) => e.value));
  check("uploaded-workbooks dropdown lists both fundamentals workbooks, not the market one", opts.includes("fundamentals.xlsx") && opts.includes("fundamentals-v2.xlsx") && !opts.includes("factset.xlsx"), opts);
  await page.select('[data-testid="fund-workbook-select"]', "fundamentals-v2.xlsx");
  await sleep(300);
  const rowsV2 = await page.$$eval('[data-testid^="fund-company-"]', (els) => els.map((e) => e.getAttribute("data-testid").slice("fund-company-".length)));
  check("picking v2 shows the companies that now come from it (both — it merged over the first)", rowsV2.length === 2, rowsV2);
  await page.select('[data-testid="fund-workbook-select"]', "fundamentals.xlsx");
  await sleep(300);
  check("picking the first workbook: no company still comes from it", (await page.$$('[data-testid^="fund-company-"]')).length === 0 && /No company currently comes from this workbook/.test((await text('[data-testid="fund-workbooks"]')) ?? ""));
  await page.select('[data-testid="fund-workbook-select"]', "");
  await page.click('[data-testid="fund-job-dismiss"]');
  await sleep(200);
  check("dismissing clears the job box and the chip", !(await exists('[data-testid="fund-job-status"]')) && !(await exists('[data-testid="fund-upload-status"]')));
  await shot("a3-background-upload");

  // ── B. Charts: Pick Series categories + step rendering ────────────────
  console.log("B Charts picker");
  await boot("#/");
  if (!(await exists('[data-testid="series-ticker-picker"]'))) await clickText("button", "Pick Series");
  await waitFor('[data-testid="series-ticker-picker"]');
  await page.click('[data-testid="series-ticker-picker"]');
  await waitFor("[cmdk-input]");
  await page.type("[cmdk-input]", "AAA");
  await sleep(300);
  const picked = await clickText("[cmdk-item]", "AAA");
  check("series ticker AAA selected", picked);
  await sleep(2500);
  // group labels come from the data-testid (innerText is upper-cased by CSS)
  const cats = await page.$$eval('[data-testid^="metric-cat-"]', (els) => els.map((e) => e.getAttribute("data-testid").slice("metric-cat-".length)));
  check("picker has per-company catalog groups 'AAA › Income Statement › Revenue' and 'AAA › Balance Sheet'", cats.includes("AAA › Income Statement › Revenue") && cats.includes("AAA › Balance Sheet") && cats.includes("AAA › Balance Sheet › Operating"), cats);
  check("catalog groups come after the built-in ones, in workbook order", cats.indexOf("Price") < cats.indexOf("AAA › Income Statement › Revenue")
    && cats.indexOf("AAA › Income Statement › Revenue") < cats.indexOf("AAA › Income Statement › Margins") && cats.indexOf("AAA › Income Statement › Margins") < cats.indexOf("AAA › Balance Sheet"), cats);
  const revGroupMetrics = await page.$$eval('[data-testid^="metric-"]', (els) => els.map((e) => e.getAttribute("data-testid")));
  const idx = (n) => revGroupMetrics.indexOf(`metric-AAA · ${n}`);
  check("fundamentals listed as (Q)/(FY) series in sheet order", idx("Total revenue (Q)") >= 0 && idx("Total revenue (Q)") < idx("Rental revenue (Q)") && idx("Rental revenue (Q)") < idx("Other (Q)"), revGroupMetrics.filter((m) => /\((Q|FY)\)/.test(m)).slice(0, 8));
  check("companion series never listed", !revGroupMetrics.some((m) => m.includes("__fiscal_period_end")));
  check("fundamentals not marked stale (378-bar window)", (await page.$eval('[data-testid="metric-AAA · Total revenue (Q)"]', (e) => e.getAttribute("data-stale"))) === null);
  await page.click('[data-testid="metric-AAA · NOI margin (Q)"]');
  await sleep(3000);
  await shot("b1-noi-margin");
  const seriesInfo = await page.evaluate(() => {
    const out = [];
    const m = window.__chartsPanes; if (!m) return out;
    for (const [, chart] of m) for (const pane of chart.panes()) for (const s of pane.getSeries()) {
      try { const o = s.options(); const d = s.data ? s.data() : []; out.push({ type: s.seriesType(), lineType: o.lineType, n: d.length, last: d.length ? d[d.length - 1].value : null }); } catch { /* skip */ }
    }
    return out;
  });
  const noi = seriesInfo.find((s) => s.type === "Line" && s.n === 8);
  check("NOI margin (Q) plotted as a staircase with 8 prints, last 68.9 (×100 from the catalog)", !!noi && noi.lineType === 1 && Math.abs(noi.last - 68.9) < 1e-6, seriesInfo);
  const legend = await page.evaluate(() => document.body.innerText);
  check("pane legend shows the series name", /NOI margin \(Q\)/.test(legend));
  // Pane header chip: the latest print's value + fiscal period (period table
  // fetch is async — wait for it).
  let periodChip = null;
  for (let i = 0; i < 20 && !periodChip; i++) { periodChip = await text('[data-testid^="chart-pane-"][data-testid$="-period"]'); if (!periodChip) await sleep(500); }
  check("pane header chip shows the latest print as '68.90% · 4Q24'", periodChip === "68.90% · 4Q24", periodChip);
  check("…with ends/reported on hover", /ends 2024-12-31 · reported 2025-02-07/.test((await page.$eval('[data-testid^="chart-pane-"][data-testid$="-period"]', (e) => e.title).catch(() => "")) ?? ""));
  // Charts Data tab: each print row carries its period chip (68.90% is the 4Q24 print).
  const dataTabChip = await page.evaluate(() => {
    const cell = [...document.querySelectorAll("tbody td")].find((td) => td.innerText.includes("68.90%"));
    return cell ? cell.innerText.replace(/\s+/g, "").trim() : null;
  });
  check("Data tab print row reads '68.90% 4Q24'", dataTabChip === "68.90%4Q24", dataTabChip);

  // ── B2. Transform popover (ƒ), pane menu Transform…, readout period ──
  console.log("B2 transforms");
  const chartSeries = () => page.evaluate(() => {
    const out = [];
    const m = window.__chartsPanes; if (!m) return out;
    for (const [id, chart] of m) for (const pane of chart.panes()) for (const s of pane.getSeries()) {
      try { const o = s.options(); const d = s.data ? s.data() : []; out.push({ pane: String(id), type: s.seriesType(), title: o.title, lineType: o.lineType, n: d.length, last: d.length ? d[d.length - 1].value : null, lastTime: d.length ? String(d[d.length - 1].time) : null }); } catch { /* skip */ }
    }
    return out;
  });
  await page.click('[data-testid="metric-transform-AAA · Total revenue (Q)"]');
  await waitFor('[data-testid="transform-picker"]');
  check("ƒ popover defaults to YoY % for a $m base", (await text('[data-testid="transform-name"]')) === "AAA · Total revenue (Q) YoY %", await text('[data-testid="transform-name"]'));
  // Phase B: the TTM basis (flow rows only) and its names
  check("ƒ popover offers the TTM basis for a flow row", await page.$eval('[data-testid="transform-basis-ttm"]', (e) => !e.disabled));
  await page.click('[data-testid="transform-basis-ttm"]');
  await page.click('[data-testid="transform-comp-none"]');
  check("TTM sum name", (await text('[data-testid="transform-name"]')) === "AAA · Total revenue (Q) TTM", await text('[data-testid="transform-name"]'));
  await page.click('[data-testid="transform-comp-YoY"]');
  check("TTM YoY % name", (await text('[data-testid="transform-name"]')) === "AAA · Total revenue (Q) TTM YoY %", await text('[data-testid="transform-name"]'));
  // Phase 0 (docs/fundamental-drivers-plan.md): the second-order "acceleration" chip
  check("ƒ popover offers the ΔQoQ acceleration on a YoY rate", await page.$eval('[data-testid="transform-order-2"]', (e) => !e.disabled));
  await page.click('[data-testid="transform-order-2"]');
  check("TTM YoY % ΔQoQ name", (await text('[data-testid="transform-name"]')) === "AAA · Total revenue (Q) TTM YoY % ΔQoQ", await text('[data-testid="transform-name"]'));
  await page.click('[data-testid="transform-comp-2Y"]');
  check("…and disables it on the 2-year cumulative (name drops the token)", (await page.$eval('[data-testid="transform-order-2"]', (e) => e.disabled)) && !/ΔQoQ/.test((await text('[data-testid="transform-name"]')) ?? ""), await text('[data-testid="transform-name"]'));
  await page.click('[data-testid="transform-comp-YoY"]');
  await page.click('[data-testid="transform-order-1"]');
  await page.click('[data-testid="transform-basis-print"]');
  check("back to the print basis", (await text('[data-testid="transform-name"]')) === "AAA · Total revenue (Q) YoY %", await text('[data-testid="transform-name"]'));
  await page.click('[data-testid="transform-comp-QoQ"]');
  check("picking QoQ renames the preview", (await text('[data-testid="transform-name"]')) === "AAA · Total revenue (Q) QoQ %");
  await page.click('[data-testid="transform-comp-YoY"]');
  await page.click('[data-testid="transform-apply"]');
  await sleep(3500);
  await shot("b2-yoy");
  let ss = await chartSeries();
  const yoy = ss.find((s) => s.type === "Line" && s.n === 4);
  check("Total revenue (Q) YoY % plotted: 4 prints, staircase, last 11.01 on 2025-02-07", !!yoy && yoy.lineType === 1 && Math.abs(yoy.last - (484 / 436 - 1) * 100) < 1e-6 && yoy.lastTime === "2025-02-07", ss);
  check("legend names the transform", /Total revenue \(Q\) YoY %/.test(await page.evaluate(() => document.body.innerText)));
  const paneIds = await page.$$eval('[data-testid^="chart-pane-"]', (els) => els.map((e) => e.getAttribute("data-testid")).filter((t) => /^chart-pane-\d+$/.test(t)));
  const yoyPane = `chart-pane-${yoy?.pane}`;
  check("transform landed in its own pane", paneIds.includes(yoyPane), { paneIds, yoyPane });
  // pane menu → Change transform → Δbps
  await page.click(`[data-testid="${yoyPane}"]`, { button: "right" });
  await waitFor('[data-testid^="pane-menu-transform-"]');
  check("pane menu offers 'Change transform' for a transform series", /Change transform/.test(await text('[data-testid^="pane-menu-transform-"]')));
  await page.click('[data-testid^="pane-menu-transform-"]');
  await waitFor('[data-testid^="pane-transform-"][data-testid$="-picker"]');
  await page.click('[data-testid^="pane-transform-"][data-testid$="-out-Δbps"]');
  await page.click('[data-testid^="pane-transform-"][data-testid$="-apply"]');
  await sleep(3500);
  ss = await chartSeries();
  const bps = ss.find((s) => s.type === "Line" && s.n === 4);
  check("swapped in place to YoY Δbps: last = (484−436)×100 = 4800", !!bps && Math.abs(bps.last - 4800) < 1e-6 && bps.pane === yoy.pane, ss);
  check("legend renamed", /Total revenue \(Q\) YoY Δbps/.test(await page.evaluate(() => document.body.innerText)));
  // pane menu → Remove transform → back to the base
  await page.click(`[data-testid="${yoyPane}"]`, { button: "right" });
  await waitFor('[data-testid^="pane-menu-transform-"]');
  await page.click('[data-testid^="pane-menu-transform-"]');
  await waitFor('[data-testid^="pane-transform-"][data-testid$="-remove"]');
  await page.click('[data-testid^="pane-transform-"][data-testid$="-remove"]');
  await sleep(3500);
  ss = await chartSeries();
  const base = ss.filter((s) => s.type === "Line" && s.n === 8 && s.pane === yoy.pane);
  check("remove transform → base series back (8 prints, last 484)", base.length === 1 && base[0].last === 484, ss);
  // readout: hover the last print → period label
  const pos = await page.evaluate((paneTestId, pid) => {
    const el = document.querySelector(`[data-testid="${paneTestId}"]`);
    const r = el.getBoundingClientRect();
    const m = window.__chartsPanes;
    const chart = m.get(Number(pid)) ?? m.get(pid);
    if (!chart) return null;
    const x = chart.timeScale().timeToCoordinate("2025-02-07");
    return x == null ? null : { x: r.left + x, y: r.top + r.height / 2 };
  }, yoyPane, yoy.pane);
  check("last print has a screen coordinate", !!pos, pos);
  if (pos) {
    await page.mouse.move(pos.x - 40, pos.y);
    await page.mouse.move(pos.x, pos.y, { steps: 4 });
    await sleep(700);
    await shot("b3-readout");
    const period = await text('[data-testid="readout-period"]');
    check("readout shows the period next to the value (4Q24 · ends 2024-12-31 · reported 2025-02-07)", /4Q24/.test(period ?? "") && /ends 2024-12-31/.test(period ?? "") && /reported 2025-02-07/.test(period ?? ""), period);
    // Between prints: the staircase carries the last print forward, and so
    // does the readout (value + the period label of the print it came from).
    const later = await page.evaluate((pid, x0) => {
      const m = window.__chartsPanes;
      const chart = m.get(Number(pid)) ?? m.get(pid);
      const ts = chart.timeScale();
      for (let dx = 24; dx < 400; dx += 8) {
        const t = ts.coordinateToTime(x0 + dx);
        if (t && String(t) !== "2025-02-07") return { dx, time: String(t) };
      }
      return null;
    }, yoy.pane, pos.x - (await page.evaluate((paneTestId) => document.querySelector(`[data-testid="${paneTestId}"]`).getBoundingClientRect().left, yoyPane)));
    check("a bar after the last print exists on the axis", !!later, later);
    if (later) {
      await page.mouse.move(pos.x + later.dx, pos.y, { steps: 4 });
      await sleep(700);
      await shot("b3-readout-carried");
      const readout = await text(`[data-testid="chart-pane-${yoy.pane}-readout"]`);
      const period2 = await text('[data-testid="readout-period"]');
      // (the mouse lands on an integer pixel, so the hovered bar may sit one
      // bar off `later.time` — only require a non-print bar after the print)
      const hoveredDate = (readout ?? "").split("\n")[0].trim();
      check(`readout near ${later.time} (no print) still shows 484 carried from the last print`, /^2025-0[2-9]-\d\d$/.test(hoveredDate) && hoveredDate !== "2025-02-07" && /484/.test(readout ?? ""), readout);
      check("…with the period label of that print (4Q24 · reported 2025-02-07)", /4Q24/.test(period2 ?? "") && /reported 2025-02-07/.test(period2 ?? ""), period2);
      check("readout names the base metric after the transform was removed (series title follows the swap)", /Total revenue \(Q\)/.test(readout ?? "") && !/YoY|Δbps/.test(readout ?? ""), readout);
    }
  }

  // ── B3. "Show fundamental transforms" lists the variants under each base ──
  console.log("B3 show transforms");
  check("transforms hidden from the list by default", !(await exists('[data-testid="metric-AAA · Total revenue (Q) YoY %"]')));
  await page.click('[data-testid="toggle-transforms"]');
  await sleep(800);
  const ids = (await page.$$eval('[data-testid^="metric-"]', (els) => els.map((e) => e.getAttribute("data-testid"))))
    .filter((i) => !i.startsWith("metric-transform-") && !i.startsWith("metric-cat-") && !i.startsWith("metric-search") && !i.startsWith("metric-family-"));
  const at2 = (n) => ids.indexOf(`metric-AAA · ${n}`);
  check("variants listed right after their base, in variant order", at2("Total revenue (Q)") >= 0 && at2("Total revenue (Q) QoQ %") === at2("Total revenue (Q)") + 1
    && at2("Total revenue (Q) 2Y Δbps") === at2("Total revenue (Q)") + 9 && at2("Total revenue (Q) TTM") === at2("Total revenue (Q)") + 10 && at2("Total revenue (Q) TTM YoY %") === at2("Total revenue (Q)") + 11
    // Phase 0 accelerations follow the first-order variants: QoQ ×3, YoY ×3, TTM YoY (7) — never 2Y
    && at2("Total revenue (Q) YoY % ΔQoQ") === at2("Total revenue (Q)") + 15 && at2("Total revenue (Q) TTM YoY % ΔQoQ") === at2("Total revenue (Q)") + 18 && at2("Total revenue (FY)") === at2("Total revenue (Q)") + 19
    && at2("Total revenue (FY) YoY %") === at2("Total revenue (FY)") + 1 && at2("Total revenue (FY) YoY % ΔYoY") === at2("Total revenue (FY)") + 7 && at2("Rental revenue (Q)") === at2("Total revenue (FY)") + 10, ids.filter((i) => i.includes("AAA · Total revenue")));
  check("no QoQ variant on an annual base", at2("Total revenue (FY) YoY %") >= 0 && at2("Total revenue (FY) QoQ %") < 0);
  check("variants carry no ƒ trailer of their own", !(await exists('[data-testid="metric-transform-AAA · Total revenue (Q) YoY %"]')));
  await page.click('[data-testid="metric-AAA · NOI margin (Q) YoY Δbps"]');
  await sleep(3500);
  ss = await chartSeries();
  check("a listed variant plots like any metric (NOI margin YoY Δbps: 4 prints, last 40)", ss.some((s) => s.type === "Line" && s.n === 4 && Math.abs(s.last - 40) < 1e-6), ss.filter((s) => s.n === 4));
  await page.click('[data-testid="toggle-transforms"]');
  await sleep(500);
  check("toggle off hides them again", !(await exists('[data-testid="metric-AAA · Total revenue (Q) YoY %"]')));

  // ── B4. Family tabs: All | Market | Fundamentals (| Other) scope the list ──
  console.log("B4 family tabs");
  const catIds = () => page.$$eval('[data-testid^="metric-cat-"]', (els) => els.map((e) => e.getAttribute("data-testid").slice("metric-cat-".length)));
  const tabCount = (k) => page.$eval(`[data-testid="metric-family-${k}"] span:last-child`, (e) => parseInt(e.textContent, 10)).catch(() => null);
  const activeTab = () => page.$eval('[data-testid="metric-family-tabs"] [data-active="1"]', (e) => e.getAttribute("data-testid")).catch(() => null);
  check("family tabs render with All / Market / Fundamentals", (await exists('[data-testid="metric-family-all"]')) && (await exists('[data-testid="metric-family-market"]')) && (await exists('[data-testid="metric-family-fundamental"]')));
  check("All is the default scope", (await activeTab()) === "metric-family-all");
  const nAll = await tabCount("all"), nMkt = await tabCount("market"), nFund = await tabCount("fundamental"), nOther = (await tabCount("other")) ?? 0;
  check("tab counts add up (All = Market + Fundamentals + Other)", nAll > 0 && nMkt > 0 && nFund > 0 && nAll === nMkt + nFund + nOther, { nAll, nMkt, nFund, nOther });
  const catsAll = await catIds();
  await page.click('[data-testid="metric-family-fundamental"]');
  await sleep(400);
  const catsFund = await catIds();
  check("Fundamentals scope: every parsed-fundamental group, no price / multiple groups", catsFund.includes("AAA › Income Statement › Revenue") && catsFund.includes("AAA › Balance Sheet")
    && !catsFund.includes("Price") && !catsFund.includes("Valuation") && catsFund.every((c) => c.includes(" › ") || /^(Default|Growth|Estimates|Guidance|Reported|REIT|Returns|Banks|Insurance|Dividends)/.test(c)), catsFund);
  check("…fundamental series still clickable there", await exists('[data-testid="metric-AAA · Total revenue (Q)"]'));
  await page.click('[data-testid="metric-family-market"]');
  await sleep(400);
  const catsMkt = await catIds();
  check("Market scope: price / multiple groups only, no parsed-fundamental groups", catsMkt.includes("Price") && !catsMkt.some((c) => c.includes(" › ")) && !(await exists('[data-testid="metric-AAA · Total revenue (Q)"]')), catsMkt);
  let catsOther = [];
  if (nOther) { await page.click('[data-testid="metric-family-other"]'); await sleep(300); catsOther = await catIds(); await page.click('[data-testid="metric-family-market"]'); await sleep(300); }
  const union = new Set([...catsMkt, ...catsFund, ...catsOther]);
  check("scopes partition the All list (no overlap, nothing lost)", union.size === catsMkt.length + catsFund.length + catsOther.length && union.size === catsAll.length && catsAll.every((c) => union.has(c)), { all: catsAll.length, mkt: catsMkt.length, fund: catsFund.length, other: catsOther.length });
  // Search runs across every family: a fundamentals-only query from the
  // Market tab shows the empty hint, and the Fundamentals count still says how many hit.
  await page.type('[data-testid="metric-search"]', "Total revenue");
  await sleep(500);
  check("search from Market tab: no rows, empty hint shown", (await catIds()).length === 0 && (await exists('[data-testid="metric-family-empty"]')));
  check("…while the Fundamentals tab count reports the matches", (await tabCount("fundamental")) >= 2 && (await tabCount("market")) === 0, { f: await tabCount("fundamental"), m: await tabCount("market") });
  const hintText = await text('[data-testid="metric-family-empty"]');
  const clickedShowAll = await clickText('[data-testid="metric-family-empty"] button', "show all");
  await sleep(600);
  check("'show all' in the hint switches back to All with the matches listed", (await activeTab()) === "metric-family-all" && (await exists('[data-testid="metric-AAA · Total revenue (Q)"]')),
    { hintText, clickedShowAll, active: await activeTab(), listed: await exists('[data-testid="metric-AAA · Total revenue (Q)"]'), cats: await catIds() });
  await page.$eval('[data-testid="metric-search"]', (e) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; s.call(e, ""); e.dispatchEvent(new Event("input", { bubbles: true })); });
  await sleep(400);
  // Persisted: the chosen scope survives a reload (same tab — boot() opens a
  // fresh tab and clears localStorage).
  await page.click('[data-testid="metric-family-fundamental"]');
  await sleep(300);
  check("scope written to localStorage", (await page.evaluate(() => localStorage.getItem("reit-viz.metricFamily.v1"))) === "fundamental");
  await page.reload({ waitUntil: "networkidle2", timeout: 120000 });
  await page.waitForSelector('[data-testid="data-mode-switch"]', { timeout: 60000 });
  await sleep(1500);
  if (!(await exists('[data-testid="series-ticker-picker"]'))) await clickText("button", "Pick Series");
  await waitFor('[data-testid="series-ticker-picker"]');
  if (!(await exists('[data-testid="metric-family-tabs"]'))) {
    await page.click('[data-testid="series-ticker-picker"]'); await waitFor("[cmdk-input]"); await page.type("[cmdk-input]", "AAA"); await sleep(300); await clickText("[cmdk-item]", "AAA"); await sleep(2500);
  }
  await waitFor('[data-testid="metric-family-tabs"]');
  check("family scope persists across reload", (await activeTab()) === "metric-family-fundamental");
  await shot("b4-family-fundamentals");
  await page.click('[data-testid="metric-family-all"]');
  await sleep(300);

  // ── C. Data Explorer: period table with catalog units ─────────────────
  console.log("C Data Explorer");
  await boot("#/data");
  await page.click('[data-testid="data-ticker-picker"]');
  await waitFor('[data-testid="data-ticker-AAA"]');
  await page.click('[data-testid="data-ticker-AAA"]');
  await waitFor('[data-testid="dx-fundamentals"]');
  await sleep(1000);
  await shot("c1-explorer");
  const head = await text('[data-testid="dx-fundamentals"]');
  check("fundamentals section header: 19 metrics, 8 quarters + 2 years, FYE Dec (cell)", /19 metrics/.test(head) && /8 quarters \+ 2 years/.test(head) && /FYE Dec \(cell\)/.test(head), head?.slice(0, 160));
  const noiRow = await text('[data-testid="dx-fund-row-NOI margin"]');
  check("NOI margin row formats as percent from the catalog (68.20%)", /68\.20%/.test(noiRow ?? ""), noiRow);
  const revRow = await text('[data-testid="dx-fund-row-Total revenue"]');
  check("Total revenue row in $m with 1 decimal (400.0 … 1,864.0)", /400\.0/.test(revRow ?? "") && /1,864\.0/.test(revRow ?? ""), revRow);
  const ndRow = await text('[data-testid="dx-fund-row-Net debt"]');
  check("Net debt row keeps the missing quarter blank", (ndRow ?? "").split("\t").length >= 10 && /1,600\.0/.test(ndRow ?? ""), ndRow);
  const section = await text('[data-testid="dx-fundamentals"]');
  check("category and sub-category rows present", /Income Statement/.test(section) && /Margins/.test(section) && /Balance Sheet/.test(section));
  check("period header shows fiscal labels", /1Q23/.test(section) && /FY24/.test(section));
  // ── C1b. Tear sheet above the period table (Phase A / P6) ──
  await waitFor('[data-testid="fund-sheet"]');
  const sheetHead = await text('[data-testid="fund-sheet-head"]');
  check("tear sheet header: latest 4Q24 reported 2025-02-07, FYE Dec, 19 rows", /AAA · latest 4Q24 \(reported 2025-02-07\)/.test(sheetHead ?? "") && /FY24/.test(sheetHead ?? "") && /FYE Dec/.test(sheetHead ?? "") && /19 rows/.test(sheetHead ?? ""), sheetHead);
  check("tear sheet is above the period table", await page.evaluate(() => (document.querySelector('[data-testid="fund-sheet"]')?.getBoundingClientRect().top ?? 1) < (document.querySelector('[data-testid="dx-fundamentals"]')?.getBoundingClientRect().top ?? 0)));
  check("Total revenue: latest 484.0, QoQ +2.5%, YoY +11.0%", (await text('[data-testid="fund-sheet-latest-Total revenue"]')) === "484.0" && /\+2\.5%/.test((await text('[data-testid="fund-sheet-qoq-Total revenue"]')) ?? "")
    && /\+11\.0%/.test((await text('[data-testid="fund-sheet-yoy-Total revenue"]')) ?? ""), [await text('[data-testid="fund-sheet-latest-Total revenue"]'), await text('[data-testid="fund-sheet-qoq-Total revenue"]'), await text('[data-testid="fund-sheet-yoy-Total revenue"]')]);
  check("NOI margin: percent row, YoY in Δ points (+0.4 pts)", /68\.90%/.test((await text('[data-testid="fund-sheet-latest-NOI margin"]')) ?? "") && /\+0\.4 pts/.test((await text('[data-testid="fund-sheet-yoy-NOI margin"]')) ?? ""), [await text('[data-testid="fund-sheet-latest-NOI margin"]'), await text('[data-testid="fund-sheet-yoy-NOI margin"]')]);
  check("Net debt YoY present (4Q24 vs 4Q23)", /%/.test((await text('[data-testid="fund-sheet-yoy-Net debt"]')) ?? ""), await text('[data-testid="fund-sheet-yoy-Net debt"]'));
  check("concept chips on mapped rows", (await text('[data-testid="fund-sheet-concept-Total revenue"]')) === "revenue" && (await text('[data-testid="fund-sheet-concept-NOI margin"]')) === "noi_margin", [await text('[data-testid="fund-sheet-concept-Total revenue"]'), await text('[data-testid="fund-sheet-concept-NOI margin"]')]);
  await page.click('[data-testid="fund-sheet-cadence-FY"]');
  await sleep(300);
  check("annual view: FY24 revenue 1,864.0, YoY +11.5%", (await text('[data-testid="fund-sheet-latest-Total revenue"]')) === "1,864.0" && /\+11\.5%/.test((await text('[data-testid="fund-sheet-yoy-Total revenue"]')) ?? ""), [await text('[data-testid="fund-sheet-latest-Total revenue"]'), await text('[data-testid="fund-sheet-yoy-Total revenue"]')]);
  await page.click('[data-testid="fund-sheet-cadence-Q"]');
  await shot("c1b-tearsheet");
  // the projected column is also a normal Data tab metric
  check("projected metric reachable in the main table's column list", (await page.evaluate(() => document.body.innerText)).includes("Fundamentals"));

  // ── C2. another picker (Data Explorer column picker) with the setting on ──
  console.log("C2 other pickers");
  await boot("#/data", { "reit-viz:fundamentals:show-transforms": "1" });
  await page.click('[data-testid="data-ticker-picker"]');
  await waitFor('[data-testid="data-ticker-AAA"]');
  await page.click('[data-testid="data-ticker-AAA"]');
  await waitFor('[data-testid="dx-fundamentals"]');
  await sleep(800);
  await page.click('[data-testid="data-column-picker"]');
  await sleep(600);
  const pickerText = await page.evaluate(() => document.body.innerText);
  check("Data Explorer column picker lists the transform variants under the catalog group", /Total revenue \(Q\) YoY %/.test(pickerText) && /Income Statement › Revenue/i.test(pickerText));
  await page.type('[data-testid="data-column-search"]', "(Q) TTM");
  await sleep(500);
  const ttmText = await page.evaluate(() => document.body.innerText);
  check("…and the TTM variants only for flow rows (Total revenue yes, NOI margin no)", /Total revenue \(Q\) TTM\b/.test(ttmText) && /Adjusted EBITDA \(Q\) TTM\b/.test(ttmText) && !/NOI margin \(Q\) TTM/.test(ttmText) && !/Net debt \(Q\) TTM/.test(ttmText), ttmText.match(/[^\n]*\(Q\) TTM[^\n]*/g)?.slice(0, 6));
  await page.keyboard.press("Escape");
  await sleep(400);
  // the table is column-virtualised: narrow it to the new column first
  await page.click('[data-testid="data-metric-filter"]');
  await page.type('[data-testid="data-metric-filter"]', "AAA · Total revenue (Q) YoY %");
  await sleep(800);
  // read the new column's rendered cells (columns AND rows are virtualised: the
  // filter leaves just this column, the newest rows are in view)
  // With the filter leaving only that column, every percent-shaped cell is one of its values
  // (data rows carry spacer cells for the virtualised columns, so index by text, not position).
  const colVals = await page.evaluate(() => {
    const hasHeader = [...document.querySelectorAll("th")].some((th) => th.innerText.includes("AAA · Total revenue (Q) YoY %"));
    const cells = [...document.querySelectorAll("tbody td")].map((td) => td.innerText.trim()).filter((t) => /^-?\d+\.\d\d%$/.test(t));
    return { hasHeader, cells };
  });
  check("the column renders percent values from the catalog units (11.01% for 4Q24 among them)", colVals.hasHeader && colVals.cells.includes("11.01%"), colVals);
  // Period chip: column header names the latest print's fiscal period; the
  // Current stat row carries it after the value.
  let colPeriod = null;
  for (let i = 0; i < 20 && !colPeriod; i++) { colPeriod = await text('[data-testid="dx-col-period-AAA · Total revenue (Q) YoY %"]'); if (!colPeriod) await sleep(500); }
  check("column header shows the latest print's period chip (4Q24)", colPeriod === "4Q24", colPeriod);
  check("…with ends/reported on hover", /ends 2024-12-31 · reported 2025-02-07/.test((await page.$eval('[data-testid="dx-col-period-AAA · Total revenue (Q) YoY %"]', (e) => e.title).catch(() => "")) ?? ""));
  if (!(await exists('[data-testid="data-stat-row-current"]'))) { await page.click('[data-testid="data-stats-toggle-row"]'); await sleep(500); }
  const curRow = await text('[data-testid="data-stat-row-current"]');
  check("Current stat row reads '11.01% · 4Q24'", /11\.01% · 4Q24/.test(curRow ?? ""), curRow);
  await shot("c2-explorer-transform");

  // ── C3. Phase C: reported-print signals in the Universal Screener, the Event
  // Lab "Fundamental print" condition and the two alert adapters ──────────
  console.log("C3 Phase C — Universal Screener");
  const FUND_IDS = ["fund.yoy_sign_flip", "fund.yoy_accel", "fund.margin_inflection", "fund.kpi_extreme", "fund.dividend_change", "fund.leverage_cross", "fund.vs_guidance_mid", "fund.print_today"];
  // Loose qualification so the 8-quarter fixture produces rows: 1M horizon, 1 occurrence, any hit rate, tiny target,
  // and a wide firing window (the last 4Q24 print sits ~23 bars before the fixture axis ends).
  const uhsSettings = { families: ["fundamental"], enabledSignalIds: FUND_IDS, horizon: "1M", hitRateThreshold: 0, minOccurrences: 1, freqFloorPerYear: 0, valuationFreqFloorPerYear: 0, targetPct: 0.5, cooldown: 1, firingLookbackBars: 60, minYearsData: 1, mode: "single" };
  await boot("#/universal-screener", { "reit-viz:universal-screener:settings": JSON.stringify(uhsSettings) });
  await waitFor('[data-testid="universal-screener-page"]');
  check("family button reads 'Fundamentals' (was 'Guidance')", (await text('[data-testid="uhs-family-fundamental"]'))?.includes("Fundamentals"), await text('[data-testid="uhs-family-fundamental"]'));
  await page.click('[data-testid="uhs-signals-toggle"]');
  await waitFor('[data-testid="uhs-signals-popover"]');
  const popText = await text('[data-testid="uhs-signals-popover"]');
  check("signals popover lists the 8 reported-print signals under Fundamentals", /Fundamentals/.test(popText ?? "") && /Reported YoY turns positive/.test(popText ?? "") && /Reported margin inflects/.test(popText ?? "") && /Reported dividend raised/.test(popText ?? "") && /FY actual vs initial guidance/.test(popText ?? "") && /Reported print \(any headline row\)/.test(popText ?? ""), popText?.slice(0, 400));
  check("…with the preset counts (5 YoY-flip concepts × 2 directions)", /Reported YoY turns positive \/ negative[\s\S]*?5×2/.test(popText ?? ""));
  await page.click('[data-testid="uhs-signals-toggle"]');
  let uc = null;
  for (let i = 0; i < 40 && !/^2 tickers/.test(uc ?? ""); i++) { uc = await text('[data-testid="uhs-universe-count"]'); if (!/^2 tickers/.test(uc ?? "")) await sleep(500); }
  check("fixture universe = 2 tickers", /^2 tickers/.test(uc ?? ""), uc);
  await page.click('[data-testid="uhs-run"]');
  await sleep(1500);
  // the rows table shows the CURRENT view — read the full library (the firing view hides BBB, whose last print is > 60 bars old)
  await page.click('[data-testid="uhs-view-library"]').catch(() => {});
  let uhsRows = [];
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    const busy = /Cancel/.test((await text('[data-testid="uhs-run"]')) ?? "");
    uhsRows = await page.$$eval('[data-testid^="uhs-row-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim()));
    if (!busy && i > 3) break;
  }
  await shot("c3-universal");
  const printRows = uhsRows.filter((r) => /Reported print \(any headline row\)/.test(r));
  check("sweep qualified rows for the fixture companies", uhsRows.length > 0, uhsRows.slice(0, 4));
  check("every row is in the Fundamentals family", uhsRows.length > 0 && uhsRows.every((r) => /Fundamentals/.test(r)), uhsRows.filter((r) => !/Fundamentals/.test(r)).slice(0, 3));
  check("'Reported print' rows for AAA and BBB, long, firing (last print within the window)", printRows.some((r) => /^AAA/.test(r) && /long/.test(r) && /ON/.test(r)) && printRows.some((r) => /^BBB/.test(r) && /long/.test(r)), printRows);
  check("AAA's print row counts the fixture's 8 quarterly prints (occurrences 7–8: the last may lack the 1M forward window)", printRows.some((r) => /^AAA/.test(r) && / [78] /.test(r)), printRows.filter((r) => /^AAA/.test(r)));
  check("'Reported dividend raised' rows (the fixture raises every quarter)", uhsRows.some((r) => /Reported dividend raised \/ cut any change long/.test(r)), uhsRows.filter((r) => /dividend/.test(r)).slice(0, 3));
  // the fixture's leverage only rises (5.0 → 5.7: a SHORT cross of 5.5×) and its price only rises, so the short row can never
  // reach a hit rate > 0 and is correctly absent; the detector itself is covered by scripts/test-fundamental-signals.ts
  check("no long leverage-cross row (leverage never falls through a level in the fixture)", !uhsRows.some((r) => /crosses a level .* long/.test(r)), uhsRows.filter((r) => /crosses/.test(r)).slice(0, 3));
  check("no sign-flip rows: fixture YoY never changes sign", !uhsRows.some((r) => /turns positive/.test(r)));
  // Alert on the library in view → the nightly adapter enriches reported-print hits with the period + value
  await page.click('[data-testid="uhs-alert"]');
  await waitFor('[data-testid="uhs-alert-create"]');
  // "every hit": a "new"-mode alert's first run is a silent baseline and stores nothing
  await page.evaluate(() => { const l = [...document.querySelectorAll("label")].find((e) => /every hit/.test(e.textContent)); l?.querySelector("input")?.click(); });
  await page.click('[data-testid="uhs-alert-create"]');
  await sleep(1500);
  const alertList = (await getJ("/api/alerts")).alerts ?? [];
  const uAlert = alertList.find((a) => a.screenId === "universal-screener");
  check("universal alert created from the page", !!uAlert, alertList.map((a) => a.screenId));

  console.log("C3 Phase C — alert adapters");
  const fpAlert = await (await fetch(B + "/api/alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "TEST fundamental prints", screenId: "fundamentals-print", route: "/data", presetKey: null, config: null, spec: { scope: "all", windowDays: 100000 }, mode: "every" }) })).json();
  check("fundamentals-print alert accepted", typeof fpAlert?.alert?.id === "number", fpAlert);
  const alertIds = [uAlert?.id, fpAlert?.alert?.id].filter((x) => typeof x === "number");
  await fetch(B + "/api/alerts/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: alertIds }) });
  let runState = null;
  for (let i = 0; i < 180; i++) { await sleep(1000); runState = (await getJ("/api/alerts")).run; if (runState && !runState.running && runState.lastFinishedAt) break; }
  check("alert run finished", !!runState && !runState.running && /alerts? ·/.test(runState.lastSummary ?? ""), runState);
  const afterRun = (await getJ("/api/alerts")).alerts ?? [];
  check("both alerts ran ok", alertIds.every((id) => /^ok/.test(afterRun.find((a) => a.id === id)?.lastStatus ?? "")), afterRun.map((a) => [a.screenId, a.lastStatus]));
  const fpHits = (await getJ(`/api/alerts/hits?alertId=${fpAlert?.alert?.id}&limit=50`)).hits ?? [];
  check("fundamentals-print: a Q and an FY hit per company (the fixture reports FY 14 days after Q4, so they are not folded)", fpHits.length === 4 && ["AAA", "BBB"].every((t) => fpHits.some((h) => h.subject === t && /^printed 4Q24 · reported 20\d\d-\d\d-\d\d$/.test(h.label)) && fpHits.some((h) => h.subject === t && /^printed FY24 · reported 20\d\d-\d\d-\d\d$/.test(h.label))), fpHits.map((h) => [h.subject, h.label]));
  const aaaHit = fpHits.find((h) => h.subject === "AAA" && /4Q24/.test(h.label));
  const aaaFy = fpHits.find((h) => h.subject === "AAA" && /FY24/.test(h.label));
  check("…FY hit reads the annual rows (Revenue 1,864 · NOI margin 68.80%, percent rows NOT re-scaled) with FY YoY", /Revenue 1,864\.0 \(11\.48% YoY\)/.test(aaaFy?.detail ?? "") && /NOI margin 68\.80% \(0\.40 pts YoY\)/.test(aaaFy?.detail ?? ""), aaaFy?.detail);
  check("…detail carries the headline reported numbers with YoY (Revenue 484 +11.01%, FFO per share 1.64, Occupancy 96.40%)", /Revenue 484/.test(aaaHit?.detail ?? "") && /11\.01% YoY/.test(aaaHit?.detail ?? "") && /FFO per share 1\.64/.test(aaaHit?.detail ?? "") && /Occupancy 96\.40%/.test(aaaHit?.detail ?? ""), aaaHit?.detail);
  check("…date = the print's axis date, direction neutral", aaaHit?.date === "2025-02-07" && aaaHit?.direction === 0, [aaaHit?.date, aaaHit?.direction]);
  const uHits = (await getJ(`/api/alerts/hits?alertId=${uAlert?.id}&limit=200`)).hits ?? [];
  const uPrint = uHits.find((h) => h.subject === "AAA" && /Reported print/.test(h.label));
  check("universal alert: AAA's print row fires (firing window) with the period and value ahead of the stats", !!uPrint && /^printed 4Q24 · Revenue 484/.test(uPrint.detail ?? "") && /1M hit/.test(uPrint.detail ?? ""), uPrint ?? uHits.slice(0, 3).map((h) => [h.subject, h.label, h.detail]));
  const uDiv = uHits.find((h) => h.subject === "AAA" && /dividend/.test(h.label));
  check("…dividend-raise hit reads 'printed 4Q24 · Dividend per share QoQ % 1.16%'", !!uDiv && /^printed 4Q24 · Dividend per share QoQ % 1\.1[56]%/.test(uDiv.detail ?? ""), uDiv?.detail);
  for (const id of alertIds) await fetch(B + `/api/alerts/${id}/delete`, { method: "POST" });
  check("test alerts deleted", ((await getJ("/api/alerts")).alerts ?? []).length === 0);

  console.log("C3 Phase C — Event Lab");
  await boot("#/event-lab");
  await page.click('[data-testid="eventlab-family-study"]');
  await waitFor('[data-testid="study-picker-single"]');
  await sleep(800);
  const pickerVal = await page.$eval('[data-testid="study-picker-single"] input', (e) => e.value);
  if (pickerVal !== "AAA") {
    await page.click('[data-testid="study-picker-single"] input');
    await page.keyboard.down("Control"); await page.keyboard.press("KeyA"); await page.keyboard.up("Control");
    await page.type('[data-testid="study-picker-single"] input', "AAA");
    await page.keyboard.press("Enter");
    await sleep(400);
  }
  check("study symbol is AAA", (await page.$eval('[data-testid="study-picker-single"] input', (e) => e.value)) === "AAA", pickerVal);
  await page.click('[data-testid="select-condition-type"]');
  await page.waitForSelector("[role=option]");
  check("condition type offers 'Fundamental print' (was 'Guidance print')", await page.$$eval("[role=option]", (els) => els.some((e) => /Fundamental print/.test(e.textContent)) && !els.some((e) => /Guidance print/.test(e.textContent))));
  await page.evaluate(() => { const o = [...document.querySelectorAll("[role=option]")].find((e) => /Fundamental print/.test(e.textContent)); o && o.click(); });
  await waitFor('[data-testid="select-fund-kind"]');
  check("defaults: Reported fundamental · FFO per share · YoY change · ≥ 0", /Reported fundamental/.test((await text('[data-testid="select-fund-kind"]')) ?? "") && /FFO per share/.test((await text('[data-testid="select-fund-concept"]')) ?? "") && /YoY change/.test((await text('[data-testid="select-fund-measure"]')) ?? "") && (await page.$eval('[data-testid="input-fund-threshold"]', (e) => e.value)) === "0",
    [await text('[data-testid="select-fund-kind"]'), await text('[data-testid="select-fund-concept"]'), await text('[data-testid="select-fund-measure"]')]);
  await page.click('[data-testid="button-run-study"]');
  let evCount = null;
  for (let i = 0; i < 60 && !/\d+ events/.test(evCount ?? ""); i++) { await sleep(500); evCount = await text('[data-testid="badge-event-count"]'); }
  check("FFO/share YoY ≥ 0 → 4 events (1Q24–4Q24 prints; the fixture's FFO grows every quarter)", evCount === "4 events", evCount);
  check("condition label names the concept", /FFO per share YoY change ≥ 0 %/.test(await page.evaluate(() => document.body.innerText)));
  // Level · any print → every quarterly print is an event, incl. equal consecutive values
  await page.click('[data-testid="select-fund-measure"]');
  await page.waitForSelector('[data-testid="fund-measure-opt-level"]');
  await page.click('[data-testid="fund-measure-opt-level"]');
  await page.click('[data-testid="select-fund-op"]');
  await page.waitForSelector('[data-testid="fund-op-opt-any"]');
  await page.click('[data-testid="fund-op-opt-any"]');
  check("threshold input hidden for 'any print'", !(await exists('[data-testid="input-fund-threshold"]')));
  await page.click('[data-testid="button-run-study"]');
  evCount = null;
  for (let i = 0; i < 60 && evCount !== "8 events"; i++) { await sleep(500); evCount = await text('[data-testid="badge-event-count"]'); }
  check("FFO/share level · any print → 8 events (every fixture quarter)", evCount === "8 events", evCount);
  // Occupancy ≤ 95.5% (percent-unit concept: threshold in its own unit)
  await page.click('[data-testid="select-fund-concept"]');
  await page.waitForSelector('[data-testid="fund-concept-opt-occupancy"]');
  await page.click('[data-testid="fund-concept-opt-occupancy"]');
  await page.click('[data-testid="select-fund-op"]');
  await page.waitForSelector("[role=option]");
  await page.evaluate(() => { const o = [...document.querySelectorAll("[role=option]")].find((e) => e.textContent.trim() === "≤"); o && o.click(); });
  await waitFor('[data-testid="input-fund-threshold"]');
  await page.click('[data-testid="input-fund-threshold"]', { clickCount: 3 });
  await page.type('[data-testid="input-fund-threshold"]', "95.5");
  await page.click('[data-testid="button-run-study"]');
  evCount = null;
  for (let i = 0; i < 60 && evCount !== "3 events"; i++) { await sleep(500); evCount = await text('[data-testid="badge-event-count"]'); }
  check("Occupancy ≤ 95.5 → 3 events (95.0, 95.2, 95.4)", evCount === "3 events", evCount);
  await shot("c3-eventlab");
  // the guidance slot is still offered
  await page.click('[data-testid="select-fund-kind"]');
  await page.waitForSelector("[role=option]");
  check("series select still offers the guidance slot", await page.$$eval("[role=option]", (els) => els.some((e) => /Guidance vs consensus/.test(e.textContent))));
  await page.keyboard.press("Escape");

  // ── C4. Phase D: the Guidance family (guidance walk) and the reported surprise basis ──
  console.log("C4 Phase D — Guidance walk");
  await page.click('[data-testid="eventlab-family-guidance"]');
  await waitFor('[data-testid="guidance-walk-page"]');
  await waitFor('[data-testid="guidance-table"]', 60000);
  await sleep(500);
  check("company select lists the two fixture companies (both carry guidance rows)", (await page.$$eval('[data-testid="guidance-company"] option', (els) => els.map((e) => e.value))).join(",") === "AAA,BBB", await page.$$eval('[data-testid="guidance-company"] option', (els) => els.map((e) => e.value)));
  check("guided metric = FFO / share (the only family with rows)", (await page.$$eval('[data-testid="guidance-family"] option', (els) => els.map((e) => e.textContent))).join(",") === "FFO / share");
  check("source line: 8 guidance prints, 2 fiscal years with an actual, FYE 12", /8 guidance prints · 2 fiscal years with an actual · FYE month 12/.test((await text('[data-testid="guidance-source"]')) ?? ""), await text('[data-testid="guidance-source"]'));
  const fy24 = await text('[data-testid="guidance-fy-FY24"]');
  check("FY24 row: initial 6.30 – 6.50 (mid 6.40) @ 4Q23, latest 6.40 – 6.60 (mid 6.50) @ 3Q24, 2 raises / 0 cuts", /6\.30 – 6\.50 \(mid 6\.40\) @ 4Q23/.test(fy24 ?? "") && /6\.40 – 6\.60 \(mid 6\.50\) @ 3Q24/.test(fy24 ?? "") && /2 \/ 0/.test(fy24 ?? ""), fy24);
  check("FY24: mid vs initial +1.6%, actual 6.44, actual vs initial +0.6%", (await text('[data-testid="guidance-fy-FY24-midvsinitial"]')) === "+1.6%" && (await text('[data-testid="guidance-fy-FY24-actual"]')) === "6.44" && (await text('[data-testid="guidance-fy-FY24-vsinitial"]')) === "+0.6%", [await text('[data-testid="guidance-fy-FY24-midvsinitial"]'), await text('[data-testid="guidance-fy-FY24-actual"]'), await text('[data-testid="guidance-fy-FY24-vsinitial"]')]);
  check("FY25 (initial only, issued with 4Q24): actual pending", /pending/.test((await text('[data-testid="guidance-fy-FY25-actual"]')) ?? ""));
  check("FY23 (no 4Q22 print in the sheet): initial = the 1Q23 print flagged 'first in-data print', actual vs initial +0.3% †", /@ 1Q23 \(first in-data print\)/.test((await text('[data-testid="guidance-fy-FY23"]')) ?? "") && (await text('[data-testid="guidance-fy-FY23-vsinitial"]')) === "+0.3% †", await text('[data-testid="guidance-fy-FY23"]'));
  check("FY24's initial is a true issuance (no flag)", !/first in-data print/.test((await text('[data-testid="guidance-fy-FY24"]')) ?? "") && (await text('[data-testid="guidance-fy-FY24-vsinitial"]')) === "+0.6%");
  check("chart rendered", await exists('[data-testid="guidance-chart"] svg'));
  await shot("c4-guidance");
  // BBB: June fiscal year — the Jun-quarter (4Q) print carries next year's guide
  await page.select('[data-testid="guidance-company"]', "BBB");
  await waitFor('[data-testid="guidance-fy-FY24"]', 30000);
  await sleep(300);
  check("BBB (June FYE): FY24 initial issued @ 4Q23 (Jun-23 quarter), actual vs initial +0.6%", /@ 4Q23/.test((await text('[data-testid="guidance-fy-FY24"]')) ?? "") && (await text('[data-testid="guidance-fy-FY24-vsinitial"]')) === "+0.6%" && /FYE month 6/.test((await text('[data-testid="guidance-source"]')) ?? ""), [await text('[data-testid="guidance-fy-FY24"]'), await text('[data-testid="guidance-source"]')]);

  console.log("C4 Phase D — reported surprise basis (engine in the real client)");
  // The fixture has no earnings dates, so the Earnings family shows no prints; exercise the engine itself through
  // Vite's module graph: AAA's 4Q24 print (2025-02-07) Core FFO/share 1.64 vs 4Q23 1.56 → +5.13% on the YoY stand-in
  // (no next-quarter / FY consensus in the fixture), EPS unmapped → unavailable.
  const rep = await page.evaluate(async () => {
    const er = await import("/src/lib/earningsReaction.ts");
    const ds = await import("/src/lib/dataService.ts");
    const dates = await ds.getDates();
    const r = dates.indexOf("2025-02-07");
    const ffo = await er.loadReportedSurprise("AAA", er.surpriseMetricDef("FFO"), dates, []);
    const auto = await er.loadReportedSurprise("AAA", er.surpriseMetricDef("auto"), dates, []);
    const eps = await er.loadReportedSurprise("AAA", er.surpriseMetricDef("EPS"), dates, []);
    return { r, ffo: { available: ffo.available, concept: ffo.concept, s: ffo.lookup("2025-02-07", r), first: ffo.lookup("2023-05-08", dates.indexOf("2023-05-08")) }, auto: { concept: auto.concept, s: auto.lookup("2025-02-06", r - 1) }, eps: { available: eps.available }, key: er.surpriseKey({ basis: "reported", metric: "FFO", bars: 3 }), label: er.surpriseLabel({ basis: "reported", metric: "auto", bars: 3 }) };
  });
  check("reported basis on AAA FFO: available, 4Q24 print = 1.64 vs 1.56 a year earlier → +5.13% (kind yoy)", rep.ffo.available && rep.ffo.concept === "ffo_ps" && rep.ffo.s?.kind === "yoy" && Math.abs(rep.ffo.s.pct - (1.64 / 1.56 - 1) * 100) < 1e-6 && rep.ffo.s.actual === 1.64 && rep.ffo.s.base === 1.56, rep.ffo);
  check("…the first print has no prior-year quarter → null", rep.ffo.first === null, rep.ffo.first);
  check("'auto' picks FFO/share for a company that maps it; a report date a day before the print still finds it (6-day window)", rep.auto.concept === "ffo_ps" && rep.auto.s?.kind === "yoy", rep.auto);
  check("EPS (unmapped) → unavailable; key / label", rep.eps.available === false && rep.key === "rep|FFO" && rep.label === "Reported Default vs Street", rep);
  // the Earnings family offers the basis + the reported metric list
  await page.click('[data-testid="eventlab-family-earnings"]');
  await waitFor('[data-testid="earnings-surprise-basis"]');
  await page.select('[data-testid="earnings-surprise-basis"]', "reported");
  await sleep(300);
  check("Earnings family: 'Reported actual vs Street' basis selectable, metric list = the concept-backed metrics, no bars select", (await page.$eval('[data-testid="earnings-surprise-basis"]', (e) => e.value)) === "reported" && (await page.$$eval('[data-testid="earnings-surprise-metric"] option', (els) => els.map((e) => e.value))).join(",") === "auto,FFO,AFFO,EPS,Sales,EBITDA,DPS" && !(await exists('[data-testid="earnings-surprise-bars"]')), await page.$$eval('[data-testid="earnings-surprise-metric"] option', (els) => els.map((e) => e.value)));

  // ── C5. Phase E — cross-section templates + coverage (docs/fundamentals-integration-plan.md §12) ──
  console.log("C5 Phase E — coverage panel");
  await boot("#/");
  await page.click('[data-testid="data-manager-btn"]');
  await waitFor('[data-testid="fund-coverage"]');
  let covSummary = null;
  for (let i = 0; i < 30 && !/2 of 2 names/.test(covSummary ?? ""); i++) { covSummary = await text('[data-testid="fund-coverage-summary"]'); if (!/2 of 2 names/.test(covSummary ?? "")) await sleep(300); }
  check("coverage summary: 2 of 2 names, 2 of 2 groups complete", /2 of 2 names · 2 of 2 groups complete/.test(covSummary ?? ""), covSummary);
  check("groups per sub-industry: Office REITs 1/1 (AAA), Retail REITs 1/1 (BBB)", (await page.$eval('[data-testid="fund-coverage-group-office-reits"]', (e) => e.dataset.covered + "/" + e.dataset.total)) === "1/1" && (await page.$eval('[data-testid="fund-coverage-group-retail-reits"]', (e) => e.dataset.covered + "/" + e.dataset.total)) === "1/1" && (await exists('[data-testid="fund-coverage-covered-AAA"]')) && (await exists('[data-testid="fund-coverage-covered-BBB"]')));
  check("covered chip carries the last print label", /AAA\s+(4Q24|FY24)/.test((await text('[data-testid="fund-coverage-covered-AAA"]')) ?? ""), await text('[data-testid="fund-coverage-covered-AAA"]'));
  check("no missing-names list when every name is covered", !(await exists('[data-testid^="fund-coverage-missing-"]')));
  check("level selector offers the classification levels", (await page.$$eval('[data-testid="fund-coverage-level"] option', (els) => els.length)) >= 1);
  await shot("c5-coverage");
  await page.click('[data-testid="fund-coverage-covered-BBB"]');
  await sleep(1200);
  check("chip click: Data Management closes and the Data Explorer opens on that name's tear sheet", !(await exists('[data-testid="fundamentals-panel"]')) && /^#\/data/.test(await page.evaluate(() => location.hash)) && /BBB/.test((await text('[data-testid="fund-sheet-head"]')) ?? ""), [await page.evaluate(() => location.hash), await text('[data-testid="fund-sheet-head"]')]);
  // a hand-off into a COLD-loaded explorer (from another page) must beat the workspace's saved ticker (BBB was just saved; ask for AAA)
  await boot("#/");
  await page.evaluate(() => { sessionStorage.setItem("reit-viz:data-explorer-ticker", "AAA"); location.hash = "#/data"; });
  await waitFor('[data-testid="fund-sheet-head"]', 30000);
  await sleep(1500);
  check("cold-load hand-off wins over the restored workspace ticker", /AAA/.test((await text('[data-testid="fund-sheet-head"]')) ?? ""), await text('[data-testid="fund-sheet-head"]'));

  console.log("C5 Phase E — Universe column + filter, picker badge");
  await boot("#/universe");
  await waitFor('[data-testid="universe-row-AAA"]');
  await sleep(500);
  check("Universe 'Reported' column: last print per covered name", /^(4Q24|FY24)$/.test((await text('[data-testid="universe-fund-AAA"]')) ?? "") && /^(4Q24|FY24)$/.test((await text('[data-testid="universe-fund-BBB"]')) ?? ""), [await text('[data-testid="universe-fund-AAA"]'), await text('[data-testid="universe-fund-BBB"]')]);
  const onlyLabel = await page.evaluate(() => document.querySelector('[data-testid="universe-fundamentals-only"]')?.closest("label")?.innerText.trim());
  check("'Reported only' toggle counts the covered names", /Reported only \(2\)/.test(onlyLabel ?? ""), onlyLabel);
  await page.click('[data-testid="universe-fundamentals-only"]');
  await sleep(500);
  check("toggle on: both covered names stay listed (the filter now feeds every tab)", (await exists('[data-testid="universe-row-AAA"]')) && (await exists('[data-testid="universe-row-BBB"]')) && (await page.$eval('[data-testid="universe-fundamentals-only"]', (e) => e.checked)));
  await page.click('[data-testid="universe-fundamentals-only"]');
  await boot("#/event-lab");
  await page.click('[data-testid="eventlab-family-study"]');
  await waitFor('[data-testid="study-picker-single"]');
  await sleep(800);
  await page.click('[data-testid="study-picker-single"] input');
  await sleep(600);
  // the study picker is a UnifiedTickerPicker with the default testId, so the badge is input-ticker-unified-reported-<T>
  check("ticker picker rows carry a 'Reported <period>' badge for covered names", (await exists('[data-testid="input-ticker-unified-reported-AAA"]')) && /Reported (4Q24|FY24)/.test((await text('[data-testid="input-ticker-unified-reported-AAA"]')) ?? ""), await text('[data-testid="input-ticker-unified-reported-AAA"]'));
  await page.keyboard.press("Escape");

  console.log("C5 Phase E — Heatmap / Ranking / Scatter / Pairs templates");
  await boot("#/heatmap");
  await waitFor('[data-testid="heatmap-page"]');
  await waitFor('[data-testid="heatmap-row-AAA"]', 60000);
  await page.click('[data-testid="heatmap-presets"]');
  await waitFor('[data-testid="heatmap-presets-builtin-reported-kpis"]');
  await page.click('[data-testid="heatmap-presets-builtin-reported-kpis"]');
  await sleep(2500);
  const repCols = await page.$$eval('[data-testid^="heatmap-sort-x:Reported"]', (els) => els.map((e) => e.getAttribute("data-testid").slice("heatmap-sort-x:".length)));
  check("'Reported KPIs' template adds the reported columns the fixture backs (SS NOI growth, occupancy, FFO/sh YoY, FFO/sh accel, net debt / EBITDA) and drops the unbacked ones (leasing spread, AFFO)", repCols.length === 5 && repCols.includes("Reported · Same-store NOI growth (Q)") && repCols.includes("Reported · Occupancy (Q)") && repCols.includes("Reported · FFO per share (Q) YoY %") && repCols.includes("Reported · FFO per share (Q) TTM YoY % ΔQoQ") && repCols.includes("Reported · Net debt / EBITDA (Q)"), repCols);
  let rowAAA = null;
  for (let i = 0; i < 30 && !/\dQ\d\d/.test(rowAAA ?? ""); i++) { rowAAA = await text('[data-testid="heatmap-row-AAA"]'); if (!/\dQ\d\d/.test(rowAAA ?? "")) await sleep(500); }
  check("AAA's row shows reported values with period chips", /\dQ\d\d/.test(rowAAA ?? ""), rowAAA?.slice(0, 200));
  await shot("c5-heatmap");
  await boot("#/ranking");
  await waitFor('[data-testid="ranking-page"]');
  await page.click('[data-testid="template-dropdown"]');
  await waitFor('[data-testid="template-reported-growth-&-quality"]');
  await page.click('[data-testid="template-reported-growth-&-quality"]');
  await sleep(2500);
  const rankChips = await page.$$eval('[data-testid^="rank-metric-chip-"]', (els) => els.map((e) => e.getAttribute("data-testid").slice("rank-metric-chip-".length)));
  check("'Reported growth & quality' template: the backed reported metrics become the ranking columns (FFO/sh TTM YoY, SS NOI growth, occupancy, leverage; AFFO / leasing spread / payout dropped as unbacked)", rankChips.length === 4 && rankChips.includes("Reported · FFO per share (Q) TTM YoY %") && rankChips.includes("Reported · Same-store NOI growth (Q)") && rankChips.includes("Reported · Occupancy (Q)") && rankChips.includes("Net debt / Reported EBITDA (annualised)"), rankChips);
  let rankRows = [];
  for (let i = 0; i < 40 && rankRows.length < 2; i++) { rankRows = await page.$$eval('[data-testid^="rank-row-"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim())); if (rankRows.length < 2) await sleep(500); }
  check("both fixture names rank on the reported columns", rankRows.length === 2 && rankRows.every((r) => /\dQ\d\d|FY\d\d/.test(r)), rankRows.map((r) => r.slice(0, 120)));
  await shot("c5-ranking");
  await boot("#/scatter");
  await waitFor('[data-testid="scatter-page"]');
  await sleep(1500);
  await page.click('[data-testid="scatter-templates-btn"]');
  await sleep(500);
  // The market fixture has no P/FFO / P/AFFO / Implied Cap Rate, so every reported preset is hidden here by its
  // MARKET axis (the prod probe sees them); the reported axes themselves must be backed.
  const scatterPresets = await page.$$eval('[data-testid^="scatter-preset-view-"]', (els) => els.map((e) => e.innerText.trim()));
  const axes = await page.evaluate(async () => { const mc = await import("/src/lib/metricCategories.ts"); return { ssNoi: mc.allMetricsAvailable(["Reported · Same-store NOI growth (Q)"]), ffoTtm: mc.allMetricsAvailable(["Reported · FFO per share (Q) TTM YoY %"]), lev: mc.allMetricsAvailable(["Net debt / Reported EBITDA (annualised)"]), pffo: mc.allMetricsAvailable(["P/FFO FY2"]) }; });
  check("Scatter: the reported axes are backed in the fixture while the market axes are not, so the reported presets stay hidden like any unbacked preset", axes.ssNoi && axes.ffoTtm && axes.lev && !axes.pffo && !scatterPresets.some((t) => /^Reported/.test(t)), { axes, scatterPresets });
  await page.keyboard.press("Escape");
  // Pairs: a reported A/B ratio joins on carried-forward prints (two companies never print the same day), a
  // basket leg on a reported metric averages the members that have it and records the coverage
  await boot("#/pairs");
  await waitFor('[data-testid="pairs-page"]');
  const pairRes = await page.evaluate(async () => {
    const ds = await import("/src/lib/dataService.ts");
    const out = {};
    const r = await ds.getPairsData("AAA", "BBB", "Reported · Occupancy (Q)", "Reported · Occupancy (Q)", 20);
    out.n = r.ratio.length; out.first = r.ratio[0]; out.last = r.ratio[r.ratio.length - 1];
    try { const r2 = await ds.getPairsData("AAA", "BBB", "P / Reported FFO (TTM)", "P / Reported FFO (TTM)", 20); out.ttmN = r2.ratio.length; out.ttmLast = r2.ratio[r2.ratio.length - 1]; } catch (e) { out.ttmErr = String(e?.message ?? e); }
    const bm = await import("/src/lib/basketMetricSeries.ts");
    const basket = { id: "t-e", name: "t", tickers: ["AAA", "BBB"], weighting: "equal", rebalance: "none", customWeights: {}, volLookback: 60, createdAt: 0, updatedAt: 0 };
    const s = await bm.basketWeightedMetricSeries(basket, "Reported · Occupancy (Q)");
    out.basketN = s.length; out.basketLast = s[s.length - 1]; out.cov = bm.basketMetricCoverage("t-e", "Reported · Occupancy (Q)");
    const s2 = await bm.basketWeightedMetricSeries({ ...basket, id: "t-e2" }, "Reported · Cash leasing spread (Q)");
    out.unbackedN = s2.length; out.cov2 = bm.basketMetricCoverage("t-e2", "Reported · Cash leasing spread (Q)");
    return out;
  });
  check("pair ratio of a reported concept: daily series over the carried prints (far more bars than the 8 prints), ratio ≈ AAA / BBB occupancy", pairRes.n > 100 && pairRes.last && pairRes.last.value > 0.5 && pairRes.last.value < 2, pairRes);
  check("…a reported × market ratio leg (P / Reported FFO (TTM), computed client-side) pairs too", pairRes.ttmN > 50 && !pairRes.ttmErr, [pairRes.ttmN, pairRes.ttmErr]);
  check("basket average of a reported concept: carried member legs, both members covered, value between the two occupancies", pairRes.basketN >= 8 && pairRes.cov && pairRes.cov.covered.length === 2 && pairRes.cov.missing.length === 0 && pairRes.basketLast && pairRes.basketLast.value > 80 && pairRes.basketLast.value < 100, pairRes);
  check("…a concept no member maps: empty series, coverage lists both as missing", pairRes.unbackedN === 0 && pairRes.cov2 && pairRes.cov2.missing.length === 2, pairRes.cov2);
  await page.click('[data-testid="pairs-template-btn"]');
  await sleep(400);
  const pairTpl = await page.$$eval('[data-testid^="pairs-template-"]', (els) => els.map((e) => e.innerText.trim()).filter((t) => /^Reported|P \/ Reported/.test(t)));
  check("Pairs metric presets include the reported A/B templates", pairTpl.length === 4, pairTpl);
  await page.keyboard.press("Escape");

  // ── C6. Phase F — revisions, export, health, print windows (docs/fundamentals-integration-plan.md §13) ──
  console.log("C6 Phase F — revisions + export on the Data Explorer");
  await boot("#/data");
  await page.click('[data-testid="data-ticker-picker"]');
  await waitFor('[data-testid="data-ticker-AAA"]');
  await page.click('[data-testid="data-ticker-AAA"]');
  await waitFor('[data-testid="dx-fundamentals-revisions"]');
  let revBtn = null;
  for (let i = 0; i < 30 && (await page.$eval('[data-testid="dx-fundamentals-revisions"]', (e) => e.dataset.count)) === "0"; i++) await sleep(300);
  revBtn = await text('[data-testid="dx-fundamentals-revisions"]');
  check("revisions button counts the cell the v2 workbook overwrote (1 revision)", /1 revision$/.test(revBtn ?? "") && (await page.$eval('[data-testid="dx-fundamentals-revisions"]', (e) => e.dataset.count)) === "1", revBtn);
  if ((await page.$eval('[data-testid="dx-fundamentals-revisions"]', (e) => e.dataset.on)) !== "1") await page.click('[data-testid="dx-fundamentals-revisions"]');
  await sleep(300);
  const revCell = await page.$eval('[data-testid="dx-fund-cell-Total revenue-1Q24"]', (e) => ({ revised: e.dataset.revised, title: e.title, text: e.innerText.trim() }));
  check("with the toggle on, AAA Total revenue 1Q24 is underlined and hovers old → new (448.0 → 999.0, fundamentals-v2.xlsx)", revCell.revised === "1" && /448\.0 → 999\.0 on \d{4}-\d{2}-\d{2} \(fundamentals-v2\.xlsx\)/.test(revCell.title) && revCell.text === "999.0", revCell);
  check("an untouched cell is not marked", (await page.$eval('[data-testid="dx-fund-cell-Total revenue-2Q24"]', (e) => e.dataset.revised ?? null)) === null);
  await page.click('[data-testid="dx-fundamentals-revisions"]');
  await sleep(200);
  check("toggle off hides the marks", (await page.$eval('[data-testid="dx-fund-cell-Total revenue-1Q24"]', (e) => e.dataset.revised ?? null)) === null);
  const xlsxHref = await page.$eval('[data-testid="dx-fundamentals-xlsx"]', (e) => e.getAttribute("href"));
  check(".xlsx link points at the export route", /\/api\/fundamentals\/AAA\.xlsx$/.test(xlsxHref ?? ""), xlsxHref);
  const xhead = await fetch(`${B}${xlsxHref}`);
  check("…and the route serves a workbook", xhead.status === 200 && /spreadsheetml/.test(xhead.headers.get("content-type") ?? ""), [xhead.status, xhead.headers.get("content-type")]);
  await shot("c6-revisions");

  console.log("C6 Phase F — Series Health fundamentals block");
  await boot("#/");
  await page.click('[data-testid="data-manager-btn"]');
  await waitFor('[data-testid="series-health-toggle"]');
  await page.click('[data-testid="series-health-toggle"]');
  await waitFor('[data-testid="series-health-fund"]', 60000);
  const fundBlock = await text('[data-testid="series-health-fund"]');
  check("Series Health lists the uploaded fundamentals: 2 companies, both stale by age (the fixture ends in 4Q24), none behind (no FMP key here)", /Uploaded fundamentals \(2 companies\)/.test(fundBlock ?? "") && /Last period more than two quarters old: AAA \(FY24\), BBB/.test(fundBlock ?? "") && /Every sheet carries the latest quarter/.test(fundBlock ?? "") && (await page.$eval('[data-testid="series-health-fund"]', (e) => e.dataset.stale)) === "2", fundBlock?.slice(0, 300));
  await shot("c6-health");

  console.log("C6 Phase F — dense-engine pickers hide print series");
  await boot("#/z-optimizer");
  await waitFor('[data-testid="optimizer-metric"]');
  await page.click('[data-testid="optimizer-metric"]');
  await waitFor('[data-testid="optimizer-metric-panel"]');
  await page.type('[data-testid="optimizer-metric-search"]', "revenue");
  await sleep(400);
  const zOpts = await page.$$eval('[data-testid^="optimizer-metric-opt-"]', (els) => els.map((e) => e.getAttribute("data-testid").slice("optimizer-metric-opt-".length)));
  check("Z-score optimizer's picker lists no parsed-fundamental rows (dense engine)", zOpts.length >= 0 && !zOpts.some((m) => /\((Q|FY)\)/.test(m) || /^Reported · /.test(m)), zOpts.slice(0, 6));
  await page.keyboard.press("Escape");
  await boot("#/correlation");
  await waitFor('[data-testid="correlation-page"]');
  const corrPickerOk = await page.evaluate(async () => {
    // the universal picker only mounts in its mode; the rule itself is checked through the shared picker model
    const vc = await import("/src/lib/valuationContext.ts").catch(() => null);
    return !!vc && vc.isPrintSeries("AAA · Total revenue (Q)") && vc.isPrintSeries("AAA · Total revenue (Q) YoY %") && !vc.isPrintSeries("close");
  });
  check("the picker's dense rule reads the shared print-series predicate (levels and transforms are print series; 'transforms' mode keeps YoY / QoQ)", corrPickerOk);

  console.log("C6 Phase F — own-history stats on prints (Ranking Hist %)");
  await boot("#/ranking");
  await waitFor('[data-testid="ranking-page"]');
  const own = await page.evaluate(async () => {
    const vc = await import("/src/lib/valuationContext.ts");
    const ds = await import("/src/lib/dataService.ts");
    const pts = await ds.getMetricSeries("AAA", "AAA · NOI margin (Q)", { slim: true });
    const vals = pts.map((p) => p.value);
    const s = vc.ownHistorySample("AAA · NOI margin (Q)", vals, 6);
    const h = vc.historyContext(s.sample, vals[vals.length - 1]);
    return { n: vals.length, prints: s.prints, sampleN: s.sample.length, enough: s.enough, pct: h?.pct ?? null };
  });
  check("NOI margin's own history is its 8 quarterly prints (rising → latest at the 100th percentile)", own.prints && own.sampleN === 8 && own.enough && own.pct === 100, own);

  // ── C7. Fundamental drivers (docs/fundamental-drivers-plan.md) ────────────
  // The fixture has no earnings dates, so the family must report the skip
  // reason instead of a table; the kernel itself is covered by
  // scripts/test-fundamental-drivers.ts and the prod probe.
  console.log("C7 Drivers — Event Lab family + acceleration template");
  await boot("#/fundamental-drivers");
  await waitFor('[data-testid="drivers-root"]');
  check("alias route lands on the Drivers family", await page.$eval('[data-testid="eventlab-family-drivers"]', (e) => e.className.includes("text-primary")));
  let dErr = null;
  for (let i = 0; i < 60 && !dErr; i++) { dErr = await text('[data-testid="drivers-error"]'); if (!dErr) await sleep(500); }
  check("the first covered fixture name auto-runs and reports 'no earnings prints' (the skip path)", /AAA|BBB/.test(dErr ?? "") && /no earnings prints/.test(dErr ?? ""), dErr);
  await page.click('[data-testid="drivers-view-group"]');
  await sleep(400);
  check("group view counts the covered names in scope", /^2 covered of /.test((await text('[data-testid="drivers-scope-count"]')) ?? ""), await text('[data-testid="drivers-scope-count"]'));
  const dk = await page.evaluate(async () => {
    const fd = await import("/src/lib/fundamentalDrivers.ts");
    const mk = (t, beta) => ({ ticker: t, headline: "ffo_ps", concepts: { occupancy: { id: "occupancy", label: "Occupancy", group: "Operating" } }, prints: Array.from({ length: 12 }, (_, i) => { const z = Math.sin(i * 1.7) * 1.3; return { reportDate: `20${20 + Math.floor(i / 4)}-0${(i % 4) * 3 + 1}-15`, reactionDate: "", period: "", y: { react: beta * z, gap: null, d5: null, d20: null, d60: null }, yExcess: { react: null, gap: null, d5: null, d20: null, d60: null }, x: { occupancy: { yoy: 90 + 5 * z } } }; }) });
    const res = fd.computeDrivers({ tickers: [mk("AAA", 1), mk("BBB", 1)], benchmark: null, skipped: [] }, { measure: "yoy", pooled: true });
    return res.rows.map((r) => [r.concept, r.names, r.n, +r.r2.toFixed(3)]);
  });
  check("kernel runs in the real client bundle (pooled, 2 names, perfect fit)", dk.length === 1 && dk[0][1] === 2 && dk[0][2] === 24 && dk[0][3] === 1, dk);
  await shot("c7-drivers");
  await boot("#/ranking");
  await waitFor('[data-testid="ranking-page"]');
  await page.click('[data-testid="template-dropdown"]');
  await waitFor('[data-testid="template-reported-acceleration"]');
  check("Ranking offers the 'Reported acceleration' template", await exists('[data-testid="template-reported-acceleration"]'));
  await page.keyboard.press("Escape");

  // ── D. Remove ─────────────────────────────────────────────────────────
  console.log("D Remove");
  await boot("#/");
  await page.click('[data-testid="data-manager-btn"]');
  await waitFor('[data-testid="fund-remove-btn"]');
  await page.click('[data-testid="fund-remove-btn"]');
  await waitFor('[data-testid="fund-result"]', 60000);
  await sleep(1000);
  check("remove reports 2 names", /Removed 2 names/.test((await text('[data-testid="fund-result"]')) ?? ""), await text('[data-testid="fund-result"]'));
  check("status back to 'no fundamentals yet'", /no fundamentals yet/.test((await text('[data-testid="fund-status-line"]')) ?? ""));
  check("server catalog empty", Object.keys((await getJ("/api/metric-catalog")).metrics).length === 0);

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
  unlink("node_modules"); unlink("scripts");
  if (KEEP) console.log(`kept ${SCRATCH}`); else { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* locked */ } }
}
console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) { console.log("failures:"); for (const f of failures) console.log(`  - ${f}`); }
process.exit(exitCode);
